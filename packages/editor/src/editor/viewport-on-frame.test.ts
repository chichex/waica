// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// A real Game builds a three.js renderer; happy-dom has no GPU, so the mock
// targets the engine's own copy of three (see viewport-scene-swap.test.tsx).
vi.mock(
  new URL('../../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Component, type Game } from '@waica/engine'
import { lastFakeRenderer, resetFakeRendering } from '../../../engine/src/test-renderer'
import { DEFAULT_EDITOR_SETTINGS } from '../project/editor-settings'
import { createViewportGame, type GameBuild } from './viewport-game'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

let componentFrames = 0

class FrameProbe extends Component {
  static override componentName = 'FrameProbe'
  override onFrame(): void {
    componentFrames += 1
  }
}

/** The Viewport's Game in `mode`, started, over a scene with one FrameProbe. */
async function startedGame(mode: GameBuild['mode']): Promise<Game> {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const game = createViewportGame(
    canvas,
    {
      scene: { waicaScene: 3, entities: [{ name: 'Rain', components: [{ type: 'FrameProbe' }] }] },
      registry: { components: { FrameProbe } },
      selected: null,
      mode,
      grid: DEFAULT_EDITOR_SETTINGS.grid,
      componentVisibility: { appearance: true, collision: false },
    },
    { mode, background: 0, viewHeight: 10 },
  )
  await game.ready()
  game.start()
  return game
}

function drawFrame(): void {
  const renderer = lastFakeRenderer()
  const drawn = renderer.renders
  renderer.loop?.(0)
  expect(renderer.renders).toBe(drawn + 1)
}

beforeEach(() => {
  resetFakeRendering()
  componentFrames = 0
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('does not run a component’s onFrame in edit mode (issue #396)', async () => {
  const game = await startedGame('edit')

  drawFrame()

  expect(componentFrames).toBe(0)
  game.dispose()
})

it('runs a component’s onFrame in Play, and still while the game is paused', async () => {
  const game = await startedGame('play')

  drawFrame()
  expect(componentFrames).toBe(1)

  game.simulate = false
  drawFrame()
  expect(componentFrames).toBe(2)
  game.dispose()
})
