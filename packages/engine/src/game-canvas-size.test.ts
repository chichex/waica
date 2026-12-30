// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type * as THREE from 'three/webgpu'
import { Game, type GameOptions } from './index'
import { fakeRendering, lastFakeRenderer, resetFakeRendering } from './test-renderer'
import { renderFrame } from './test-sprite-batches'

/** Tells the Game built last to look at its canvas again, as the browser does. */
let notifyResize = (): void => {}

class ResizeObserverStub {
  constructor(callback: () => void) {
    notifyResize = callback
  }

  observe(): void {}
  disconnect(): void {}
}

/** A Game over an 800×400 canvas whose `size` a test may change, with a spy on every setSize after the first. */
function sizedGame(options: Partial<GameOptions> = {}) {
  const size = { width: 800, height: 400 }
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  })
  document.body.append(canvas)
  const game = new Game({ canvas, ...options })
  return { game, size, setSize: vi.spyOn(lastFakeRenderer(), 'setSize') }
}

beforeEach(() => {
  document.body.innerHTML = ''
  resetFakeRendering()
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('when a Game sizes its canvas (issue #407)', () => {
  it('never on a zoom, which still frames the camera', () => {
    const { game, setSize } = sizedGame()
    for (let view = 5; view <= 64; view += 1) game.setViewHeight(view)
    expect(setSize).not.toHaveBeenCalled()
    const camera = game.camera as THREE.OrthographicCamera
    expect([camera.top, camera.bottom, camera.left, camera.right]).toEqual([32, -32, -64, 64])
  })

  it.each([
    { width: 1000, height: 400 },
    { width: 800, height: 500 },
  ])('once when the canvas becomes $width×$height', (next) => {
    const { size, setSize } = sizedGame()
    Object.assign(size, next)
    notifyResize()
    notifyResize()
    expect(setSize.mock.calls).toEqual([[next.width, next.height, false]])
  })

  it('once when the pixel ratio changes', () => {
    const { setSize } = sizedGame()
    lastFakeRenderer().setPixelRatio(2)
    notifyResize()
    notifyResize()
    expect(setSize.mock.calls).toEqual([[800, 400, false]])
  })
})

describe('the render quality a Game chooses (issue #408)', () => {
  it.each([
    { density: 3, pixelRatio: 2 },
    { density: 1, pixelRatio: 1 },
  ])('is antialiased at pixel ratio $pixelRatio by default on a screen of density $density', ({ density, pixelRatio }) => {
    vi.stubGlobal('devicePixelRatio', density)
    const { game } = sizedGame()
    expect(lastFakeRenderer().antialias).toBe(true)
    expect(lastFakeRenderer().getPixelRatio()).toBe(pixelRatio)
    expect(game.maxPixelRatio).toBe(2)
  })

  it('takes antialias and maxPixelRatio from its options', () => {
    vi.stubGlobal('devicePixelRatio', 3)
    const { game } = sizedGame({ antialias: false, maxPixelRatio: 1 })
    expect(lastFakeRenderer().antialias).toBe(false)
    expect(lastFakeRenderer().getPixelRatio()).toBe(1)
    expect(game.maxPixelRatio).toBe(1)
  })

  it('changes maxPixelRatio while it runs, with one setSize per change', () => {
    vi.stubGlobal('devicePixelRatio', 3)
    const { game, setSize } = sizedGame()
    game.maxPixelRatio = 1.5
    expect(game.maxPixelRatio).toBe(1.5)
    expect(lastFakeRenderer().getPixelRatio()).toBe(1.5)
    expect(setSize.mock.calls).toEqual([[800, 400, false]])
    game.maxPixelRatio = 1.5
    expect(setSize).toHaveBeenCalledTimes(1)
  })

  it('never draws finer than the screen, whatever the cap', () => {
    vi.stubGlobal('devicePixelRatio', 3)
    const { game } = sizedGame()
    game.maxPixelRatio = 4
    expect(game.maxPixelRatio).toBe(4)
    expect(lastFakeRenderer().getPixelRatio()).toBe(3)
  })
})

describe('the Post Effects at the render quality a Game chooses (issue #408)', () => {
  /** The target the Post Effects read the scene from, as one more frame drew it. */
  function postTarget(game: Game): unknown {
    fakeRendering.draws.length = 0
    renderFrame(game)
    return fakeRendering.draws[0]?.target
  }

  it.each([
    { antialias: undefined, samples: 4 },
    { antialias: false, samples: 0 },
  ])('draw into a target of $samples samples with antialias: $antialias', async ({ antialias, samples }) => {
    const { game } = sizedGame({ antialias })
    await game.ready()
    game.post.vignette = { intensity: 1, radius: 0 }
    expect(postTarget(game)).toMatchObject({ samples })
  })

  it('draw the frame after a new maxPixelRatio at that ratio', async () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const { game } = sizedGame()
    await game.ready()
    game.post.vignette = { intensity: 1, radius: 0 }
    expect(postTarget(game)).toMatchObject({ width: 1600, height: 800 })
    game.maxPixelRatio = 1
    expect(postTarget(game)).toMatchObject({ width: 800, height: 400 })
  })
})
