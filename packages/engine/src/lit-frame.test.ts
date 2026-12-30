// @vitest-environment happy-dom
// What FrameComposer.prepare() compiles (issue #409). How a frame is drawn: game-lit-frame.test.ts.
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { FakeTextureBackend, flush } from './assets/test-helpers.js'
import { Game } from './game.js'
import type { GameResolution } from './game-options.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { meshes, renderFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'

useSpriteBatchTestEnvironment()

const SHEET = '/sheet.png'

async function readyGame(resolution?: GameResolution): Promise<Game> {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, textures: new FakeTextureBackend(), resolution })
  await game.ready()
  return game
}

const prepare = (game: Game): Promise<void> => game.assets.prepare([SHEET], { pixelArt: true })

/** The MSAA samples of each compile's target, in order; 'canvas' for the canvas. */
function compiledFor(): (number | 'canvas')[] {
  return fakeRendering.compiles.map(({ target }) => (target instanceof THREE.RenderTarget ? target.samples : 'canvas'))
}

it.each([
  { resolution: undefined, targets: ['canvas', 4] },
  { resolution: { width: 320, height: 180 }, targets: ['canvas', 4, 0] },
])('compiles for the canvas, the Post Effects and, only under a fixed resolution, the pixel-perfect frame: $targets', async ({ resolution, targets }) => {
  const game = await readyGame(resolution)

  await prepare(game)

  expect(compiledFor()).toEqual(targets)
  for (const { scene, camera } of fakeRendering.compiles) {
    expect(scene).toBe(game.scene)
    expect(camera).toBe(game.cameraRig.orthographic)
  }
  // One mesh for every target, drawn nowhere and never in the scene.
  expect(new Set(fakeRendering.compiles.map(({ object }) => object)).size).toBe(1)
  expect(fakeRendering.draws).toEqual([])
  expect(meshes(game)).toEqual([])
  expect(lastFakeRenderer().renderTarget).toBeNull()
  game.dispose()
})

it('draws into the same Post Effects target it compiled for', async () => {
  const game = await readyGame()
  await prepare(game)
  game.post.vignette = { intensity: 0.5, radius: 0.5 }
  renderFrame(game)
  expect(fakeRendering.draws[0]?.target).toBe(fakeRendering.compiles[1]?.target)
  game.dispose()
})

it('binds the canvas again as soon as each compile starts, before anything else runs', async () => {
  const game = await readyGame()
  const renderer = lastFakeRenderer()
  const calls: unknown[] = []
  const bind = renderer.setRenderTarget.bind(renderer)
  const compile = renderer.compileAsync.bind(renderer)
  vi.spyOn(renderer, 'setRenderTarget').mockImplementation((target) => {
    calls.push(target)
    bind(target)
  })
  vi.spyOn(renderer, 'compileAsync').mockImplementation((...args) => {
    calls.push('compile')
    return compile(...args)
  })

  await prepare(game)

  const post = fakeRendering.compiles[1]?.target
  // Bound, compiled, back to the canvas; and once more when the compile settles, as three binds its target again.
  expect(calls).toEqual([null, 'compile', null, null, post, 'compile', null, null])
  game.dispose()
})

it('draws a frame to the canvas while a compile for another target is still pending', async () => {
  const game = await readyGame()
  let open = (): void => {}
  fakeRendering.compileGate = new Promise<void>((resolve) => {
    open = resolve
  })
  const prepared = prepare(game)
  await flush()
  // The canvas compile settles; the Post Effects one waits behind a new gate.
  const settleCanvas = open
  fakeRendering.compileGate = new Promise<void>((resolve) => {
    open = resolve
  })
  settleCanvas()
  await flush()
  expect(compiledFor()).toEqual(['canvas', 4])
  expect(lastFakeRenderer().renderTarget).toBe(fakeRendering.compiles[1]?.target)

  renderFrame(game)
  expect(fakeRendering.draws.map((draw) => draw.target)).toEqual([null])

  open()
  await prepared
  expect(lastFakeRenderer().renderTarget).toBeNull()
  game.dispose()
})

it('binds the canvas again when a compile throws, reports it, and still prepares the next image', async () => {
  const game = await readyGame()
  const renderer = lastFakeRenderer()
  const compile = vi.spyOn(renderer, 'compileAsync')
  compile.mockImplementationOnce(() => Promise.resolve())
  compile.mockImplementationOnce(() => {
    throw new Error('shader lost')
  })

  await expect(prepare(game)).rejects.toThrow('shader lost')
  expect(renderer.renderTarget).toBeNull()

  await prepare(game)
  expect(compiledFor()).toEqual(['canvas', 4])
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  game.assets.release([SHEET])
  expect(warn).not.toHaveBeenCalled()
  game.dispose()
})
