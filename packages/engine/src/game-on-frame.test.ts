// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { fakeRendering, lastFakeRenderer, resetFakeRendering } from './test-renderer'
import { Component } from './component'
import { MAX_STEPS_PER_FRAME } from './fixed-step'
import { frameMs } from './fixed-step-test-support'
import { Game } from './game'
import type { YSortBatchParticipant, YSortEntry } from './render-sort'
import { loadScene } from './scene'
import { defined } from './test-support'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

/** What ran, in order: the probes' hooks, the host's and the draw. */
const events: string[] = []

class FrameProbe extends Component {
  static override componentName = 'FrameProbe'
  override onUpdate(): void {
    events.push('step')
  }
  override onFrame(): void {
    events.push('component')
  }
}

/** Reports the projected position its hook sees, and when the y-sort asks for its entries. */
class SortedProbe extends Component implements YSortBatchParticipant {
  static override componentName = 'SortedProbe'
  readonly layer = 0
  override onFrame(): void {
    const { x, y } = this.entity.node.position
    events.push(`frame at ${x},${y}`)
  }
  ySortEntries(): readonly YSortEntry[] {
    events.push('sort')
    return []
  }
  setSortZ(): void {}
  setSortZs(): void {}
}

function makeGame(): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  return new Game({ canvas })
}

/** A started Game with one FrameProbe and one host callback. */
function startedGame(): Game {
  const game = makeGame()
  game.spawn('Subject').add(FrameProbe)
  game.onFrame(() => events.push('host'))
  game.start()
  return game
}

/** Runs one animation frame at `time` ms and returns what ran in it. */
function frameAt(time: number): string[] {
  const { loop } = lastFakeRenderer()
  if (!loop) throw new Error('Game.start() did not install a frame callback')
  events.length = 0
  loop(time)
  return [...events]
}

beforeEach(() => {
  resetFakeRendering()
  fakeRendering.onRender = () => events.push('render')
  events.length = 0
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('runs once in a late frame, after its last step and before the draw, the component first', async () => {
  const game = startedGame()
  await game.ready()
  frameAt(0)

  const steps = Array.from({ length: MAX_STEPS_PER_FRAME }, () => 'step')
  expect(frameAt(1_000)).toEqual([...steps, 'component', 'host', 'render'])
  game.dispose()
})

it('runs once in a frame with zero steps', async () => {
  const game = startedGame()
  await game.ready()

  expect(frameAt(0)).toEqual(['component', 'host', 'render'])
  game.dispose()
})

it('runs once per frame while the game is paused, with Game Time standing still', async () => {
  const game = startedGame()
  await game.ready()
  frameAt(0)
  frameAt(frameMs(60))
  const pausedAt = game.time.now
  expect(pausedAt).toBeGreaterThan(0)

  game.simulate = false

  expect(frameAt(2 * frameMs(60))).toEqual(['component', 'host', 'render'])
  expect(frameAt(1_000)).toEqual(['component', 'host', 'render'])
  expect(game.time.now).toBe(pausedAt)
  game.dispose()
})

it('does not run in a frame before ready(), which draws nothing', async () => {
  const game = startedGame()

  expect(frameAt(0)).toEqual([])
  expect(frameAt(frameMs(60))).toEqual(['step'])

  await game.ready()
  expect(frameAt(2 * frameMs(60))).toEqual(['step', 'component', 'host', 'render'])
  game.dispose()
})

it('skips the components and keeps the host while the editor is editing', async () => {
  const game = startedGame()
  await game.ready()
  game.editing = true

  expect(frameAt(0)).toEqual(['host', 'render'])
  game.dispose()
})

it('stops calling a host callback once it unsubscribes', async () => {
  const game = startedGame()
  const off = game.onFrame(() => events.push('second host'))
  await game.ready()
  expect(frameAt(0)).toEqual(['component', 'host', 'second host', 'render'])

  off()

  expect(frameAt(0)).toEqual(['component', 'host', 'render'])
  game.dispose()
})

it('sees the entities already projected and runs before the y-sort', async () => {
  const game = makeGame()
  loadScene(
    game,
    {
      waicaScene: 3,
      render: { projection: 'isometric', sort: 'y' },
      entities: [{ name: 'Subject', components: [{ type: 'SortedProbe' }] }],
    },
    { components: { SortedProbe } },
  )
  await game.ready()
  game.start()
  defined(game.find('Subject')).position.set(4, 2, 0)

  expect(frameAt(0)).toEqual(['frame at 2,-3', 'sort', 'render'])
  game.dispose()
})
