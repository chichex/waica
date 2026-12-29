// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module: the WebGPURenderer is the one thing happy-dom
// cannot host.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { moveSolid, SIMULATION_STEP, Solid, type SceneEntityJson } from '@waica/engine'
import { seeded, withoutIndex } from '../../engine/src/test-solid-index.js'
import { PlatformerMotor } from './platformer-motor'
import { disposeWorlds, movingPlatformWorld, solidAt, standingOn } from './test-moving-platform-world'
import { RAMP_UP_LEFT, RAMP_UP_RIGHT } from './test-platformer-world'

// Issue #397, ADR 0065: the motor reads the Solids around its whole step once,
// from the index. A step may lean on none that read left out.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  disposeWorlds()
  vi.unstubAllGlobals()
})

/** A walled level with ramps both ways, a steep wedge, steps, one-way platforms and ramps, a ceiling and a lift. */
const LEVEL: SceneEntityJson[] = [
  solidAt('Floor', [0, -0.5], { width: 40, height: 1 }),
  solidAt('Left wall', [-16, 5], { width: 1, height: 12 }),
  solidAt('Right wall', [16, 5], { width: 1, height: 12 }),
  solidAt('Ceiling', [0, 9], { width: 40, height: 1 }),
  solidAt('Ramp', [4, 1], { width: 4, height: 2, shape: 'polygon', points: RAMP_UP_RIGHT }),
  solidAt('Plateau', [8, 1], { width: 4, height: 2 }),
  solidAt('Ramp down', [11, 1], { width: 2, height: 2, shape: 'polygon', points: RAMP_UP_LEFT }),
  solidAt('Wedge', [-5, 1.5], { width: 1.5, height: 3, shape: 'polygon', points: RAMP_UP_RIGHT }),
  solidAt('Step', [-9, 0.1], { width: 2, height: 0.2 }),
  solidAt('Ledge', [-2, 2.5], { width: 3, height: 0.4, oneWay: true }),
  solidAt('One-way ramp', [-12, 1], { width: 3, height: 1.5, shape: 'polygon', points: RAMP_UP_LEFT, oneWay: true }),
  solidAt('Lift', [1, 3], { width: 2, height: 0.4 }),
]

/** One random act of whoever plays: run some way, jump, drop through, or be thrown hard. */
function act(motor: PlatformerMotor, random: (min: number, max: number) => number): number | null {
  const roll = random(0, 1)
  if (roll < 0.04) motor.jump()
  else if (roll < 0.06) motor.dropThrough()
  else if (roll < 0.07) Object.assign(motor, { vx: random(-60, 60), vy: random(-60, 30) })
  return roll > 0.95 ? Math.floor(random(-1, 2)) : null
}

/** Everything a motor is after each step of a random run through the level. */
function runOf(maxSlope: number, indexed: boolean): (number | boolean)[][] {
  const world = movingPlatformWorld(LEVEL)
  if (!indexed) withoutIndex(world.game)
  const entity = world.game.spawn('Hero')
  entity.position.set(0, standingOn(0), 0)
  const motor = entity.add(PlatformerMotor, { maxSlope })
  const lift = world.find('Lift').get(Solid)
  if (!lift) throw new Error('no lift')
  const random = seeded(maxSlope + 1)
  let direction = 1
  return Array.from({ length: 1500 }, (_, step) => {
    direction = act(motor, random) ?? direction
    moveSolid(lift, Math.cos(step / 20) / 20, Math.sin(step / 25) / 20)
    motor.tick(SIMULATION_STEP)
    motor.runTowards(direction, SIMULATION_STEP)
    motor.applyGravity(SIMULATION_STEP)
    motor.step(SIMULATION_STEP)
    return [entity.position.x, entity.position.y, motor.vx, motor.vy, motor.grounded]
  })
}

describe('PlatformerMotor reading the Solid index', () => {
  it.each([0, 30, 45, 80, 89])('plays a level step by step as with the full list (maxSlope %i)', (maxSlope) => {
    const steps = runOf(maxSlope, true)

    expect(steps).toEqual(runOf(maxSlope, false))
    // It got about: it stood, it flew, and it was not stuck in one place.
    expect(new Set(steps.map(([, , , , grounded]) => grounded))).toEqual(new Set([true, false]))
    expect(new Set(steps.map(([x]) => Math.round(Number(x)))).size).toBeGreaterThan(5)
  })
})

describe('PlatformerMotor far from most Solids', () => {
  const farWalls = (count: number): SceneEntityJson[] =>
    Array.from({ length: count }, (_, index) => solidAt(`Wall-${index}`, [100 + (index % 25) * 2, 100 + Math.floor(index / 25) * 2], {}))

  it.each([
    [10, 45],
    [500, 45],
    [500, 89],
  ])('asks nothing of %i far walls as it walks (maxSlope %i)', (count, maxSlope) => {
    const { game } = movingPlatformWorld([solidAt('Floor', [0, -0.5], { width: 9, height: 1 }), ...farWalls(count)])
    const entity = game.spawn('Hero')
    entity.position.set(0, standingOn(0), 0)
    const motor = entity.add(PlatformerMotor, { maxSlope })
    motor.step(SIMULATION_STEP)
    const asked = game.entities.filter(({ name }) => name.startsWith('Wall-')).map((wall) => vi.spyOn(wall, 'get'))

    for (let step = 0; step < 20; step++) {
      motor.runTowards(1, SIMULATION_STEP)
      motor.applyGravity(SIMULATION_STEP)
      motor.step(SIMULATION_STEP)
    }

    expect(asked).toHaveLength(count)
    expect(asked.filter((get) => get.mock.calls.length > 0)).toEqual([])
    expect(motor.grounded).toBe(true)
    expect(entity.position.x).toBeGreaterThan(1)
  })
})
