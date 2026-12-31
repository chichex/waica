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

import { installArchetype, resetRegistries, StateMachine, type SceneEntityJson } from '@waica/engine'
import { Health } from './health'
import { PlatformerMotor } from './platformer-motor'
import { PLAYER_ROLE } from './player-states'
import {
  disposeWorlds,
  movingPlatformWorld,
  platformAt,
  playerAt,
  solidAt,
  standingOn,
  type MovingPlatformWorld,
  type TestPlatform,
} from './test-moving-platform-world'

// Issue #315: the stock player on a moving platform. Each case runs with the
// platform updating before the player and after it: entity order decides
// which comes first in a Simulation Step, and both must play the same.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  installArchetype({ roles: { player: PLAYER_ROLE } })
})

afterEach(() => {
  disposeWorlds()
  vi.unstubAllGlobals()
  resetRegistries()
})

/** A floor whose top is at y = 0. */
const FLOOR = solidAt('Floor', [0, -0.5], { width: 60, height: 1 })

/** Which of the two updates first in each Simulation Step. */
type Order = 'platform first' | 'player first'

/** What a case loads: where the player stands, the platform named Platform, and other entities. */
interface Level {
  player: [number, number]
  platform: TestPlatform
  others?: SceneEntityJson[]
}

/** The level's entities, the player and the platform in `order`. */
function level(order: Order, { player: [x, y], platform, others = [] }: Level) {
  const player = playerAt(x, y)
  const moving = platformAt('Platform', platform)
  const world = movingPlatformWorld(order === 'platform first' ? [...others, moving, player] : [...others, player, moving])
  const body = world.find('Player')
  const motor = body.get(PlatformerMotor)
  if (!motor) throw new Error('no motor')
  return { world, player: body, motor, platform: world.find('Platform') }
}

/** Holds or releases each action. */
function press(world: MovingPlatformWorld, operation: 'hold' | 'release', ...actions: string[]): void {
  for (const action of actions) world.game.input.injectAction(action, operation)
}

function carriesSideways(order: Order): void {
  const { world, player, motor, platform } = level(order, {
    player: [0.5, standingOn(1.25)],
    // The omitted path is still the XY shuttle, in either entity order.
    platform: { at: [0, 1], solid: { width: 3, height: 0.5 }, platform: {} },
  })
  let airborne = 0
  world.step(60, () => {
    if (!motor.grounded) airborne++
    expect(player.position.x - platform.position.x).toBeCloseTo(0.5, 6)
  })
  expect(airborne).toBe(0)
  expect(player.position.x).toBeCloseTo(2.5, 6)
  expect(player.position.y).toBeCloseTo(standingOn(1.25), 4)
}

function carriesUpAndDown(order: Order): void {
  const { world, player, motor, platform } = level(order, {
    player: [0, standingOn(1.25)],
    platform: { at: [0, 1], solid: { width: 3, height: 0.5 }, platform: { path: [[0, 3]], speed: 2 } },
  })
  let airborne = 0
  world.step(180, () => {
    if (!motor.grounded) airborne++
    expect(player.position.y).toBeCloseTo(platform.position.y + 0.25 + 0.475, 4)
  })
  expect(airborne).toBe(0)
  expect(platform.position.y).toBeCloseTo(1, 6)
}

function pushesAlongTheFloor(order: Order): void {
  const block = { at: [0, 0.5] as [number, number], solid: { width: 1, height: 1 }, platform: { path: [[3, 0]], speed: 2 } }
  const { world, player, motor, platform } = level(order, { player: [2, standingOn(0)], platform: block, others: [FLOOR] })
  world.step(60)
  expect(platform.position.x).toBeCloseTo(2, 6)
  // Flush against the block's right side (half the block plus half the hitbox).
  expect(player.position.x).toBeCloseTo(2.95, 4)
  expect(motor.grounded).toBe(true)
  expect(player.get(Health)?.current).toBe(3)
}

function killsWhatItSquashes(order: Order): void {
  const block = { at: [0, 0.5] as [number, number], solid: { width: 1, height: 1 }, platform: { path: [[4, 0]], speed: 2 } }
  const wall = solidAt('Wall', [4, 1.5], { width: 1, height: 3 })
  const { world, player } = level(order, { player: [2.5, standingOn(0)], platform: block, others: [FLOOR, wall] })
  const health = player.get(Health)
  let steps = 0
  while (steps < 120 && health?.current !== 0) {
    world.step()
    steps++
  }
  expect(health?.current).toBe(0)
  // The block reaches the player pinned to the wall a little after one second.
  expect(steps).toBeGreaterThan(60)
  expect(steps).toBeLessThan(70)
  world.step()
  expect(player.get(StateMachine)?.current).toBe('dead')
}

/** A 3×0.25 one-way platform starting at (0, 2), its top at 2.125. */
const oneWayAt2 = (path: number[][], speed: number): TestPlatform => ({
  at: [0, 2],
  solid: { width: 3, height: 0.25, oneWay: true },
  platform: { path, speed },
})

function dropsThroughOneWay(order: Order): void {
  const { world, player, motor, platform } = level(order, {
    player: [0, standingOn(2.125)],
    platform: oneWayAt2([[0, 2]], 1),
    others: [FLOOR],
  })
  world.step(30)
  expect(motor.grounded).toBe(true)
  expect(player.position.y).toBeCloseTo(platform.position.y + 0.125 + 0.475, 4)

  press(world, 'hold', 'down', 'jump')
  world.step()
  press(world, 'release', 'jump', 'down')
  expect(motor.grounded).toBe(false)
  world.step(90)

  expect(motor.grounded).toBe(true)
  expect(player.position.y).toBeCloseTo(standingOn(0), 4)
  expect(platform.position.y).toBeGreaterThan(2.5)
}

function jumpsUpThroughOneWay(order: Order): void {
  const { world, player, motor, platform } = level(order, {
    player: [0.5, standingOn(0)],
    platform: oneWayAt2([[2, 0]], 1),
    others: [FLOOR],
  })
  world.step(5)
  press(world, 'hold', 'jump')
  world.step()
  expect(motor.grounded).toBe(false)
  for (let frame = 0; frame < 120 && !motor.grounded; frame++) world.step()
  press(world, 'release', 'jump')
  expect(player.position.y).toBeCloseTo(standingOn(2.125), 4)

  const offset = player.position.x - platform.position.x
  world.step(30)
  expect(motor.grounded).toBe(true)
  expect(player.position.x - platform.position.x).toBeCloseTo(offset, 6)
}

describe.each<Order>(['platform first', 'player first'])('PlatformerMotor on a MovingPlatform, %s', (order) => {
  it('carries the player standing on it sideways, grounded on every step', () => carriesSideways(order))
  it('carries the player up and back down, grounded on every step', () => carriesUpAndDown(order))
  it('pushes the player standing in its way along the floor', () => pushesAlongTheFloor(order))
  it('kills the player it squashes against a wall', () => killsWhatItSquashes(order))
  it('drops the player through a moving one-way platform with down + jump', () => dropsThroughOneWay(order))
  it('lets the player jump up through a moving one-way platform, land on it and ride it', () => jumpsUpThroughOneWay(order))
})
