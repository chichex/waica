// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module: the WebGPURenderer is the one thing happy-dom
// cannot host.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { PlatformerMotor } from '@waica/behaviors'
import { Game, installArchetype, resetRegistries, type Entity } from '@waica/engine'
import { ARCHETYPE } from './manifest'
import { defined } from '../../engine/src/test-support'

// Issue #286 dogfooded: the demo's one-way ledge and ramp, played through
// the archetype's own scene, prefabs, bindings and player role.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetRegistries()
})

/** The demo with its slimes gone, and the Player standing at `x` on the ground. */
function demoAt(x: number) {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(ARCHETYPE.bundle)
  const game = new Game({ canvas, bindings: ARCHETYPE.bindings })
  game.registerSceneCatalog({ scenes: { main: ARCHETYPE.scene }, registry: ARCHETYPE.registry })
  expect(game.loadSceneByName('main')).toBe(true)
  for (const name of ['Slime-1', 'Slime-2']) defined(game.find(name), name).destroy()
  const player: Entity = defined(game.find('Player'), 'the Player')
  const motor = defined(player.get(PlatformerMotor), 'the PlatformerMotor')
  player.position.x = x
  player.position.y = -3
  const step = (): void => {
    ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
  }
  for (let frame = 0; frame < 60; frame++) step()
  expect(motor.grounded).toBe(true)
  /** Where the Player's center rests on a surface whose top is at `top`. */
  const standingOn = (top: number): number => top + motor.hitboxHeight / 2
  return { game, player, motor, step, standingOn }
}

/** The top of Ramp-1 (4×2 at (18.5, -3), rising to the right) under x, where it lies over the ramp. */
const rampTop = (x: number): number => -4 + (x - 16.5) / 2

it('walks the Player up the ramp onto the plateau and back down, on the ground every step', () => {
  const { game, player, motor, step, standingOn } = demoAt(15.9)
  expect(player.position.y).toBeCloseTo(standingOn(-4), 3)
  const airborne: number[] = []
  // Issue #342: on the ramp its feet, under its center, are on the surface, not a corner's float above it.
  let float = 0
  game.input.injectAction('right', 'hold')
  for (let frame = 0; frame < 120 && player.position.x < 22.5; frame++) {
    step()
    if (!motor.grounded) airborne.push(player.position.x)
    if (player.position.x > 17 && player.position.x < 20) {
      float = Math.max(float, Math.abs(player.position.y - standingOn(rampTop(player.position.x))))
    }
  }
  expect(float).toBeLessThan(1e-3)
  game.input.injectAction('right', 'release')
  expect(player.position.x).toBeGreaterThanOrEqual(22.5)
  expect(player.position.y).toBeCloseTo(standingOn(-2), 3)
  game.input.injectAction('left', 'hold')
  for (let frame = 0; frame < 120 && player.position.x > 16; frame++) {
    step()
    if (!motor.grounded) airborne.push(player.position.x)
  }
  expect(player.position.x).toBeLessThanOrEqual(16)
  expect(player.position.y).toBeCloseTo(standingOn(-4), 3)
  expect(airborne).toEqual([])
})

it('jumps the Player up through the one-way ledge, lands on it, and drops back through with down + jump', () => {
  const { game, player, motor, step, standingOn } = demoAt(-5.5)
  // A full jump (a tapped one is cut short and does not reach the ledge),
  // released for a step after landing so the next press is a new one.
  const jumpAndLand = (): void => {
    game.input.injectAction('jump', 'hold')
    step()
    expect(motor.grounded).toBe(false)
    for (let frame = 0; frame < 120 && !motor.grounded; frame++) step()
    game.input.injectAction('jump', 'release')
    step()
    expect(motor.grounded).toBe(true)
  }
  jumpAndLand()
  expect(player.position.y).toBeCloseTo(standingOn(-2), 3)
  game.input.injectAction('down', 'hold')
  jumpAndLand()
  expect(player.position.y).toBeCloseTo(standingOn(-4), 3)
})
