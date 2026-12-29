// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type * as THREE from 'three/webgpu'
import { Game } from './index'
import { lastFakeRenderer, resetFakeRendering } from './test-renderer'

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
function sizedGame() {
  const size = { width: 800, height: 400 }
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  })
  document.body.append(canvas)
  const game = new Game({ canvas })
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
