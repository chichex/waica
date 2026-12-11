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

// Issue #315 dogfooded: the demo's shuttle over the pit and its one-way lift
// by the left wall, played through the archetype's own scene, prefabs,
// bindings and player role.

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

/** Where the Player's center rests on a surface whose top is at `top`. */
const standingOn = (top: number): number => top + 0.475

/** The demo with its slimes gone and the Player put at (x, y) before the first Simulation Step. */
function demoWithPlayerAt(x: number, y: number) {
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
  player.position.y = y
  let airborne = 0
  /** Runs `frames` Simulation Steps, counting the ones that end with the Player off the ground. */
  const step = (frames = 1): void => {
    for (let frame = 0; frame < frames; frame++) {
      ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
      if (!motor.grounded) airborne++
    }
  }
  return { game, player, motor, step, airborne: () => airborne }
}

it('rides the Player across the pit on the shuttle, through Coin-3, and onto the far ground', () => {
  const { game, player, motor, step, airborne } = demoWithPlayerAt(3.5, standingOn(-2.25))
  const shuttle = defined(game.find('Shuttle-1'), 'the shuttle')
  // A second and a half to the far end of its path, three units right.
  step(90)
  expect(shuttle.position.x).toBeCloseTo(6.5, 6)
  expect(player.position.x).toBeCloseTo(6.5, 6)
  expect(player.position.y).toBeCloseTo(standingOn(-2.25), 4)
  expect(airborne()).toBe(0)
  expect(game.find('Coin-3')).toBeUndefined()

  game.input.injectAction('right', 'hold')
  step(45)
  game.input.injectAction('right', 'release')
  step(30)
  expect(motor.grounded).toBe(true)
  expect(player.position.x).toBeGreaterThan(8.5)
  expect(player.position.y).toBeCloseTo(standingOn(-4), 4)
})

it('lifts the Player to Coin-7, and drops it back through the lift on its way down with down + jump', () => {
  const { game, player, motor, step, airborne } = demoWithPlayerAt(-12.5, standingOn(-2.375))
  const lift = defined(game.find('Lift-1'), 'the lift')
  // Five units up at 1.5 units a second.
  step(200)
  expect(lift.position.y).toBeCloseTo(2.5, 6)
  expect(player.position.y).toBeCloseTo(standingOn(2.625), 4)
  expect(airborne()).toBe(0)
  expect(game.find('Coin-7')).toBeUndefined()

  // Its one-second stop at the top, then half a second back down.
  step(90)
  expect(lift.position.y).toBeCloseTo(1.75, 6)
  expect(motor.grounded).toBe(true)
  game.input.injectAction('down', 'hold')
  game.input.injectAction('jump', 'hold')
  step()
  game.input.injectAction('jump', 'release')
  game.input.injectAction('down', 'release')
  expect(motor.grounded).toBe(false)
  step(90)
  expect(motor.grounded).toBe(true)
  expect(player.position.y).toBeCloseTo(standingOn(-4), 4)
  // The lift, still on its way down, is above the Player's head.
  expect(lift.position.y - 0.125).toBeGreaterThan(player.position.y + 0.475)
})

it('lets the Player jump up through the rising lift from the ground and ride it', () => {
  const { game, player, motor, step } = demoWithPlayerAt(-12.5, standingOn(-4))
  const lift = defined(game.find('Lift-1'), 'the lift')
  // A step on the ground first: a jump needs ground under the feet.
  step()
  game.input.injectAction('jump', 'hold')
  step()
  expect(motor.grounded).toBe(false)
  for (let frame = 0; frame < 120 && !motor.grounded; frame++) step()
  game.input.injectAction('jump', 'release')
  expect(motor.grounded).toBe(true)
  expect(player.position.y).toBeCloseTo(lift.position.y + 0.125 + 0.475, 4)
  expect(lift.position.y).toBeGreaterThan(-2.5)
  const below = lift.position.y
  step(30)
  expect(motor.grounded).toBe(true)
  expect(lift.position.y).toBeGreaterThan(below)
  expect(player.position.y).toBeCloseTo(lift.position.y + 0.125 + 0.475, 4)
})
