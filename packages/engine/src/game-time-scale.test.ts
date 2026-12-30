// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { MAX_STEPS_PER_FRAME } from './fixed-step.js'
import { frameMs } from './fixed-step-test-support.js'
import { Game } from './game.js'
import { RUNTIME_BRIDGE_SYMBOL, type RuntimeBridge } from './runtime-bridge.js'
import { loadScene, type SceneJson } from './scene.js'
import { lastFakeRenderer, resetFakeRendering } from './test-renderer.js'
import { defined } from './test-support.js'

// Issue #412: `game.time.scale` changes how many Simulation Steps a frame
// runs, never what a step does. What `interpolate` draws in slow motion is in
// game-step-interpolation.test.ts, and the input of a frame with no step in
// game-gamepad.test.ts and input-touch.test.ts.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

const games: Game[] = []
let clock = 0

beforeEach(() => {
  resetFakeRendering()
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  for (const game of games.splice(0)) game.dispose()
  Reflect.deleteProperty(globalThis, RUNTIME_BRIDGE_SYMBOL)
  vi.unstubAllGlobals()
})

/** Plays `count` frames of the last Game's display, each one `ms` long: 60 Hz unless it says otherwise. */
function frames(count: number, ms = frameMs(60)): void {
  for (let played = 0; played < count; played += 1) {
    const { loop } = lastFakeRenderer()
    if (!loop) throw new Error('the Game installed no frame callback')
    clock += ms
    loop(clock)
  }
}

function startGame(): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas })
  games.push(game)
  game.start()
  return game
}

/** A started Game whose clock is seeded: its next frame counts whole. */
function playingGame(): Game {
  const game = startGame()
  frames(1)
  return game
}

/** How many Simulation Steps `work` runs. */
function stepsIn(game: Game, work: () => void): number {
  let steps = 0
  const off = game.onUpdate(() => {
    steps += 1
  })
  work()
  off()
  return steps
}

/** Gains speed on every step, so where it is depends on how many ran and on how long each one was. */
class Falling extends Component {
  static override componentName = 'Falling'
  private speed = 0
  override onUpdate(dt: number): void {
    this.speed += 30 * dt
    this.entity.position.y -= this.speed * dt
  }
}

/** What `count` 60 Hz frames at `scale` come to. */
function outcome(scale: number, count: number): { heights: number[]; now: number; firedAt: number } {
  const game = playingGame()
  game.time.scale = scale
  const rock = game.spawn('Rock')
  rock.add(Falling)
  const heights: number[] = []
  let firedAt = 0
  game.time.after(0.1, () => {
    firedAt = heights.length + 1
  })
  game.onUpdate(() => heights.push(rock.position.y))
  frames(count)
  return { heights, now: game.time.now, firedAt }
}

it('runs 15 steps in one second at 0.25, with the result of 15 steps at normal speed', () => {
  const slow = outcome(0.25, 60)

  expect(slow.heights).toHaveLength(15)
  expect(slow.firedAt).toBe(6)
  expect(slow).toEqual(outcome(1, 15))
})

it('runs 2 steps in each 60 Hz frame at 2, and no more than the cap in a long one', () => {
  const game = playingGame()
  game.time.scale = 2

  expect(stepsIn(game, () => frames(1))).toBe(2)
  expect(stepsIn(game, () => frames(1, 300))).toBe(MAX_STEPS_PER_FRAME)
})

/** Writes the scale as its scene goes away. */
class SlowsOnExit extends Component {
  static override componentName = 'SlowsOnExit'
  override onDestroy(): void {
    this.game.time.scale = 0.5
  }
}

/** Sets the scale of the scene it comes with. */
class DoublesOnReady extends Component {
  static override componentName = 'DoublesOnReady'
  override onReady(): void {
    this.game.time.scale = 2
  }
}

const room = (...types: string[]): SceneJson => ({
  waicaScene: 3,
  entities: types.map((type) => ({ name: type, components: [{ type }] })),
})

/** A Game slowed down in a scene that writes the scale on its way out. */
function slowedGame(): Game {
  const game = playingGame()
  game.registerSceneCatalog({
    scenes: { cave: room('SlowsOnExit'), hall: room(), race: room('DoublesOnReady') },
    registry: { components: { SlowsOnExit, DoublesOnReady } },
  })
  game.loadSceneByName('cave')
  game.time.scale = 0.25
  return game
}

it.each([
  { change: 'another scene loads', name: 'hall' },
  { change: 'the same scene loads again', name: 'cave' },
])('goes back to 1 when $change between two frames', ({ name }) => {
  const game = slowedGame()
  game.loadSceneByName(name)
  expect(game.time.scale).toBe(1)
})

it.each([
  { change: 'another scene', name: 'hall' },
  { change: 'the same scene', name: 'cave' },
])('goes back to 1 when a step asks for $change', ({ name }) => {
  const game = slowedGame()
  const loaded = vi.fn()
  game.events.on('sceneLoaded', loaded)
  const off = game.onUpdate(() => {
    off()
    game.loadSceneByName(name)
  })

  // At 0.25 the fourth frame runs the step that asks, and the fifth one loads.
  frames(4)
  expect([game.time.scale, loaded.mock.calls]).toEqual([0.25, []])
  frames(1)
  expect([game.time.scale, loaded.mock.calls]).toEqual([1, [[name]]])
})

it('goes back to 1 on the first load of a Game and on an unload', () => {
  const game = playingGame()
  game.time.scale = 0.25
  loadScene(game, room(), { components: {} })
  expect(game.time.scale).toBe(1)

  game.time.scale = 0.25
  game.unloadScene()
  expect(game.time.scale).toBe(1)
})

it('keeps what the incoming scene sets in onReady, and what the game sets on sceneLoaded', () => {
  const game = slowedGame()
  game.loadSceneByName('race')
  expect(game.time.scale).toBe(2)

  game.events.on('sceneLoaded', () => {
    game.time.scale = 3
  })
  game.loadSceneByName('hall')
  expect(game.time.scale).toBe(3)
})

it('steps a Run Session by the steps it asks for, and plays it in real time at the scale', () => {
  const registered: RuntimeBridge[] = []
  Object.defineProperty(globalThis, RUNTIME_BRIDGE_SYMBOL, {
    configurable: true,
    value: { protocolVersion: 1, register: (bridge: RuntimeBridge) => registered.push(bridge), unregister: () => {} },
  })
  const game = startGame()
  const bridge = defined(registered[0])
  game.time.scale = 0.25

  expect(stepsIn(game, () => bridge.control({ operation: 'step', frames: 60 }))).toBe(60)

  bridge.control({ operation: 'resume' })
  frames(1) // seeds the clock
  expect(stepsIn(game, () => frames(60))).toBe(15)
})
