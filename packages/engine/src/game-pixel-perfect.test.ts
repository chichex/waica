// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The camera center at each render, as the renderer saw it. */
const drawn = { centers: [] as Array<{ x: number; y: number }> }

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { fakeRendering, lastFakeRenderer, resetFakeRendering } from './test-renderer'
import { isFrameQuad } from './frame-quad'
import {
  Component,
  Game,
  type CameraVelocity,
  type CameraVelocityProvider,
  type GameOptions,
  type OrthographicSceneCameraJson,
  type SceneJson,
  type SceneRenderJson,
} from './index'
import type { RuntimeMetadata } from './runtime-bridge'
import { RuntimeInspector } from './runtime-inspection'
import { defined } from './test-support'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

/** Reports Runner's run to the scene camera, so its lookahead leads the follow. */
class RunVelocity extends Component implements CameraVelocityProvider {
  getCameraVelocity(): CameraVelocity {
    return { vx: 8.22, vy: -3.66 }
  }
}

const RESOLUTION = { width: 640, height: 360 }
const ZOOM = 10

interface Center {
  x: number
  y: number
}

/** A ready Game over a canvas of `size` CSS px. */
async function readyGame(options: Partial<GameOptions> = {}, size = { width: 640, height: 360 }): Promise<Game> {
  const host = document.createElement('div')
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, {
    clientWidth: { value: size.width, configurable: true },
    clientHeight: { value: size.height, configurable: true },
  })
  host.append(canvas)
  document.body.append(host)
  const game = new Game({ canvas, ...options })
  await game.ready()
  return game
}

/** One render frame running `steps` Simulation Steps. */
function frame(game: Game, steps = 1): void {
  ;(game as unknown as { runFrame(steps: number): void }).runFrame(steps)
}

/** A scene whose camera follows "Runner" with smoothing and lookahead, drawn per `render`. */
function followScene(render?: SceneRenderJson, camera: OrthographicSceneCameraJson = {}): SceneJson {
  return {
    waicaScene: 3,
    camera: { follow: 'Runner', zoom: ZOOM, smoothing: 6, lookahead: 1.5, lookaheadY: 0.5, deadzoneWidth: 0.5, deadzoneHeight: 0.5, ...camera },
    ...(render ? { render } : {}),
    entities: [{ name: 'Runner', position: [0, 0] }],
  }
}

/** Loads `scene` and runs Runner by fractions of a pixel every step, its lookahead on; each frame's simulated and drawn centers. */
function play(game: Game, scene: SceneJson, frames = 40): Array<{ base: Center; drawn: Center }> {
  game.registerSceneCatalog({ scenes: { main: scene }, registry: { components: {} } })
  game.loadSceneByName('main')
  const runner = defined(game.find('Runner'))
  runner.add(RunVelocity)
  game.onUpdate(() => {
    runner.position.x += 0.137
    runner.position.y -= 0.061
  })
  const out: Array<{ base: Center; drawn: Center }> = []
  for (let index = 0; index < frames; index += 1) {
    drawn.centers.length = 0
    frame(game)
    out.push({ base: { x: game.camera.position.x, y: game.camera.position.y }, drawn: defined(drawn.centers.at(-1)) })
  }
  return out
}

/** How far `value` is from the nearest whole multiple of `pixel`, in pixels. */
function offGrid(value: number, pixel: number): number {
  const pixels = value / pixel
  return Math.abs(pixels - Math.round(pixels))
}

beforeEach(() => {
  document.body.innerHTML = ''
  drawn.centers.length = 0
  resetFakeRendering()
  fakeRendering.onRender = (scene, camera) => {
    if (!isFrameQuad(scene)) drawn.centers.push({ x: camera.position.x, y: camera.position.y })
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a pixel-perfect scene draws from whole frame pixels (ADR 0040)', () => {
  it('draws from exactly the simulated center while the scene is not pixel-perfect', async () => {
    const game = await readyGame({ resolution: RESOLUTION })
    const frames = play(game, followScene())
    expect(frames.some(({ base }) => offGrid(base.x, ZOOM / RESOLUTION.height) > 0.01)).toBe(true)
    for (const { base, drawn: at } of frames) expect(at).toEqual(base)
  })

  it('snaps the drawn camera to whole pixels of the fixed resolution, within half a pixel of the simulated one', async () => {
    const game = await readyGame({ resolution: RESOLUTION })
    const pixel = ZOOM / RESOLUTION.height
    const frames = play(game, followScene({ pixelPerfect: true }))
    expect(frames.some(({ base }) => offGrid(base.x, pixel) > 0.01)).toBe(true)
    for (const { base, drawn: at } of frames) {
      expect(offGrid(at.x, pixel)).toBeLessThan(1e-6)
      expect(offGrid(at.y, pixel)).toBeLessThan(1e-6)
      expect(Math.abs(at.x - base.x)).toBeLessThanOrEqual(pixel / 2 + 1e-9)
      expect(Math.abs(at.y - base.y)).toBeLessThanOrEqual(pixel / 2 + 1e-9)
    }
  })

  it('leaves the simulated follow, lookahead and smoothing exactly as without it', async () => {
    const smooth = play(await readyGame({ resolution: RESOLUTION }), followScene())
    const snapped = play(await readyGame({ resolution: RESOLUTION }), followScene({ pixelPerfect: true }))
    expect(snapped.map(({ base }) => base)).toEqual(smooth.map(({ base }) => base))
  })

  it('draws the same pixels for the same Simulation Steps', async () => {
    const first = play(await readyGame({ resolution: RESOLUTION }), followScene({ pixelPerfect: true }))
    const again = play(await readyGame({ resolution: RESOLUTION }), followScene({ pixelPerfect: true }))
    expect(again).toEqual(first)
  })
})

describe('the drawn camera of a pixel-perfect scene, filling the canvas, shaken or in 3D (ADR 0040)', () => {
  it('snaps to whole drawing-buffer pixels when the game fills the canvas', async () => {
    const game = await readyGame({}, { width: 800, height: 450 })
    const pixel = ZOOM / 450
    for (const { drawn: at } of play(game, followScene({ pixelPerfect: true }), 20)) {
      expect(offGrid(at.x - (ZOOM * (800 / 450)) / 2, pixel)).toBeLessThan(1e-6)
      expect(offGrid(at.y - ZOOM / 2, pixel)).toBeLessThan(1e-6)
    }
  })

  it('snaps a shaken camera too, and the shake never reaches the simulated center', async () => {
    const game = await readyGame({ resolution: RESOLUTION })
    const pixel = ZOOM / RESOLUTION.height
    game.registerSceneCatalog({ scenes: { main: followScene({ pixelPerfect: true }) }, registry: { components: {} } })
    game.loadSceneByName('main')
    game.cameraEffects.shake({ intensity: 0.4, seconds: 1 })
    for (let index = 0; index < 20; index += 1) {
      drawn.centers.length = 0
      frame(game)
      const at = defined(drawn.centers.at(-1))
      expect(offGrid(at.x, pixel)).toBeLessThan(1e-6)
      expect(offGrid(at.y, pixel)).toBeLessThan(1e-6)
    }
    expect(game.camera.position.x).toBe(0)
    expect(game.camera.position.y).toBe(0)
  })

  it('ignores the switch in a 3D scene', async () => {
    const game = await readyGame({ resolution: RESOLUTION })
    game.registerSceneCatalog({
      scenes: { main: { waicaScene: 3, render: { space: '3d', pixelPerfect: true }, entities: [] } },
      registry: { components: {} },
    })
    game.loadSceneByName('main')
    expect(game.pixelFrame.active).toBe(false)
  })
})

describe('the drawn camera at a fractional pixel ratio, and on a still frame (ADR 0040)', () => {
  // At a fractional device pixel ratio the drawing buffer is floored on each axis, so a buffer pixel is not as wide
  // as it is tall in world units: each axis snaps to its own (1093×615 CSS px at 1.25 is a 1366×768 buffer).
  it('snaps each axis to its own drawing-buffer pixel at a fractional device pixel ratio', async () => {
    const ratio = window.devicePixelRatio
    Object.defineProperty(window, 'devicePixelRatio', { value: 1.25, configurable: true })
    try {
      const game = await readyGame({}, { width: 1093, height: 615 })
      const [at] = play(game, followScene({ pixelPerfect: true }, { follow: '', position: [123.4567, -45.678] }), 1)
      const camera = game.camera as THREE.OrthographicCamera
      const width = camera.right - camera.left
      const height = camera.top - camera.bottom
      expect(offGrid(defined(at).drawn.x - width / 2, width / 1366)).toBeLessThan(1e-6)
      expect(offGrid(defined(at).drawn.y - height / 2, height / 768)).toBeLessThan(1e-6)
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true })
    }
  })

  // The 2D camera is drawn every frame: a frame that neither shakes nor snaps moves nothing and allocates nothing.
  it('computes no drawn center on a frame that neither shakes nor snaps', async () => {
    const game = await readyGame({ resolution: RESOLUTION })
    game.registerSceneCatalog({ scenes: { main: followScene() }, registry: { components: {} } })
    game.loadSceneByName('main')
    const drawnCenter = vi.spyOn(game.cameraRig, 'drawnCenter')
    frame(game, 3)
    expect(drawnCenter).not.toHaveBeenCalled()
  })
})

describe('a pixel-perfect frame under a fixed resolution (ADR 0040)', () => {
  it('draws the scene into a target the size of the resolution without MSAA, then scales it onto the canvas', async () => {
    const game = await readyGame({ resolution: RESOLUTION }, { width: 1366, height: 768 })
    play(game, followScene({ pixelPerfect: true }), 1)
    const draws = fakeRendering.draws.slice(-2)
    const target = draws[0]?.target
    expect(target).toBeInstanceOf(THREE.RenderTarget)
    expect(target).toMatchObject({ width: 640, height: 360, samples: 0 })
    expect(isFrameQuad(draws[1]?.scene)).toBe(true)
    expect(draws[1]?.target).toBeNull()
  })

  // On WebGL2 three clears the canvas into whatever framebuffer is bound, so a bare clear() after the target's
  // pass would wipe the frame just drawn and leave the letterbox uncleared (seen in the e2e): the quad's own
  // render pass clears the whole canvas, scissor off, to the letterbox's black.
  it('clears the letterbox in the render pass of the quad, the scissor off, and turns the scissor back on', async () => {
    const game = await readyGame({ resolution: RESOLUTION }, { width: 1366, height: 768 })
    play(game, followScene({ pixelPerfect: true }), 1)
    const renderer = lastFakeRenderer()
    expect(fakeRendering.draws.at(-1)).toMatchObject({ target: null, autoClear: true, scissorTest: false })
    const clear = renderer.clearColor
    expect(clear instanceof THREE.Color ? clear.getHex() : clear).toBe(0x000000)
    expect(renderer.clearAlpha).toBe(1)
    expect(renderer.scissorTest).toBe(true)
  })

  it('draws straight to the canvas when the scene is not pixel-perfect', async () => {
    const game = await readyGame({ resolution: RESOLUTION }, { width: 1366, height: 768 })
    play(game, followScene(), 1)
    expect(fakeRendering.draws.at(-1)?.target).toBeNull()
    expect(isFrameQuad(fakeRendering.draws.at(-1)?.scene)).toBe(false)
  })
})

describe('the whole-scale viewport of a pixel-perfect frame (ADR 0040)', () => {
  it('shows the frame at the largest whole scale, and every screen mapping uses that rect', async () => {
    const game = await readyGame({ resolution: RESOLUTION }, { width: 1366, height: 768 })
    play(game, followScene({ pixelPerfect: true }, { follow: '', position: [0, 0] }), 1)
    const viewport = defined(lastFakeRenderer().viewport)
    expect([viewport.x, viewport.y, viewport.width, viewport.height].map(Math.floor)).toEqual([43, 24, 1280, 720])
    const center = defined(game.worldToScreen({ x: 0, y: 0 }))
    expect(center.x).toBeCloseTo(43 + 640, 0)
    expect(center.y).toBeCloseTo(24 + 360, 0)
    const corner = defined(game.worldToScreen({ x: (-ZOOM * 16) / 9 / 2, y: ZOOM / 2 }))
    expect(corner.x).toBeCloseTo(43, 0)
    expect(corner.y).toBeCloseTo(24, 0)
    const canvas = defined(document.querySelector('canvas'))
    canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 43 + 640 + 64, clientY: 24 + 360, button: 0 }))
    expect(defined(game.pointer.takePending()).point.x).toBeCloseTo(((64 / 1280) * ZOOM * 16) / 9, 2)
    // A click on the whole-scale letterbox is not a click on the world.
    canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 20, clientY: 384, button: 0 }))
    expect(game.pointer.takePending()).toBeNull()
  })

  it('gives the letterbox back when the next scene is not pixel-perfect, or when it unloads', async () => {
    const game = await readyGame({ resolution: RESOLUTION }, { width: 1366, height: 768 })
    play(game, followScene({ pixelPerfect: true }), 1)
    game.unloadScene()
    expect(game.pixelFrame.active).toBe(false)
    const viewport = defined(lastFakeRenderer().viewport)
    expect(viewport.width).toBeCloseTo(1365.33, 1)
    expect(viewport.height).toBe(768)
  })

  it('covers the whole canvas without a fixed resolution, with no setSize when the scene unloads (issue #407)', async () => {
    const game = await readyGame({}, { width: 1366, height: 768 })
    const setSize = vi.spyOn(lastFakeRenderer(), 'setSize')
    play(game, followScene({ pixelPerfect: true }), 1)
    game.unloadScene()
    expect(setSize).not.toHaveBeenCalled()
    expect(lastFakeRenderer().viewport).toEqual({ x: 0, y: 0, width: 1366, height: 768 })
  })
})

describe('a pixel-perfect frame under a lower maxPixelRatio (issue #408)', () => {
  it('keeps a whole scale, smaller on the screen, and every screen mapping uses that rect', async () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const game = await readyGame({ resolution: RESOLUTION }, { width: 960, height: 540 })
    play(game, followScene({ pixelPerfect: true }, { follow: '', position: [0, 0] }), 1)
    const rect = (): number[] => {
      const { x, y, width, height } = defined(lastFakeRenderer().viewport)
      return [x, y, width, height].map(Math.floor)
    }
    expect(rect()).toEqual([0, 0, 960, 540])
    game.maxPixelRatio = 1
    expect(rect()).toEqual([160, 90, 640, 360])
    const corner = defined(game.worldToScreen({ x: (-ZOOM * 16) / 9 / 2, y: ZOOM / 2 }))
    expect(corner.x).toBeCloseTo(160, 0)
    expect(corner.y).toBeCloseTo(90, 0)
  })
})

describe('the Runtime Snapshot of a pixel-perfect scene (ADR 0040)', () => {
  it('reports where the frame is drawn from beside the simulated center', async () => {
    const game = await readyGame({ resolution: RESOLUTION })
    const pixel = ZOOM / RESOLUTION.height
    const frames = play(game, followScene({ pixelPerfect: true }), 12)
    const { view } = new RuntimeInspector(game).snapshot({ frame: 12 } as RuntimeMetadata)
    expect(view.kind).toBe('orthographic')
    if (view.kind !== 'orthographic') return
    const last = defined(frames.at(-1))
    expect(view.position[0]).toBeCloseTo(last.base.x, 5)
    const at = defined(view.drawn)
    expect(at[0]).toBeCloseTo(last.drawn.x, 5)
    expect(at[1]).toBeCloseTo(last.drawn.y, 5)
    expect(offGrid(at[0], pixel)).toBeLessThan(1e-4)
  })

  it('reports no drawn center for a scene that is not pixel-perfect', async () => {
    const game = await readyGame({ resolution: RESOLUTION })
    play(game, followScene(), 2)
    const { view } = new RuntimeInspector(game).snapshot({ frame: 2 } as RuntimeMetadata)
    expect('drawn' in view).toBe(false)
  })
})
