// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { FrameDepthOfField } from './frame-depth-of-field.js'
import type { Game } from './game.js'
import { loadScene } from './scene.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeRendering, lastFakeRenderer, type FakeDraw } from './test-renderer.js'
import { renderFrame } from './test-sprite-batches.js'

use3dTestEnvironment()
afterEach(() => vi.restoreAllMocks())

function frameDraws(game: Game): FakeDraw[] {
  fakeRendering.draws.length = 0
  renderFrame(game)
  return [...fakeRendering.draws]
}

function isTarget(value: unknown): value is THREE.RenderTarget {
  return value instanceof THREE.RenderTarget
}

function targetOf(draw: FakeDraw | undefined): THREE.RenderTarget {
  const target = draw?.target
  if (!isTarget(target)) throw new Error('expected a draw into a render target')
  return target
}

it('draws depth of field alone, reuses it for live edits and resize, and releases it at zero radius', async () => {
  const adopt = vi.spyOn(FrameDepthOfField.prototype, 'adopt')
  const { game } = await ready3dGame()
  loadScene(game, scene3d([], { post: { depthOfField: {} } }), registryOf({}))
  const [scene, blur, canvas] = frameDraws(game)
  const target = targetOf(scene)
  const filtered = targetOf(blur)
  expect(scene?.scene).toBe(game.scene)
  expect(target.depthTexture).toBeInstanceOf(THREE.DepthTexture)
  expect(target.samples).toBe(0)
  expect(filtered.depthBuffer).toBe(false)
  expect(canvas?.target).toBeNull()
  expect(adopt).toHaveBeenLastCalledWith(expect.objectContaining({ maxRadius: 6 }))

  game.post.depthOfField = { focusDistance: 9, maxRadius: 3 }
  lastFakeRenderer().setSize(800, 450)
  expect(frameDraws(game).map(({ target }) => target)).toEqual([target, filtered, null])
  expect([target.width, target.height, filtered.width, filtered.height]).toEqual([800, 450, 800, 450])
  expect(adopt).toHaveBeenLastCalledWith(expect.objectContaining({ distance: 9, maxRadius: 3 }))

  const dispose = vi.spyOn(target, 'dispose')
  const disposeFiltered = vi.spyOn(filtered, 'dispose')
  game.post.depthOfField = { maxRadius: 0 }
  expect(frameDraws(game).map(({ target }) => target)).toEqual([null])
  expect(dispose).toHaveBeenCalledOnce()
  expect(disposeFiltered).toHaveBeenCalledOnce()
  game.dispose()
})

it('keeps the ordinary HDR pass as the effect goes on and then off', async () => {
  const { game } = await ready3dGame()
  loadScene(game, scene3d([], { post: { hdr: true } }), registryOf({}))
  const target = targetOf(frameDraws(game)[0])
  expect(target.depthTexture).toBeNull()
  expect(target.samples).toBe(4)
  game.post.depthOfField = { maxRadius: 0 }
  expect(frameDraws(game).map(({ target: bound }) => bound)).toEqual([target, null])
  expect(fakeRendering.renderTargets).toEqual([target])

  game.post.depthOfField = { maxRadius: 6 }
  const [scene, blur] = frameDraws(game)
  const filtered = targetOf(blur)
  const dispose = vi.spyOn(filtered, 'dispose')
  expect(targetOf(scene).depthTexture).toBeInstanceOf(THREE.DepthTexture)
  expect(filtered.texture.type).toBe(THREE.HalfFloatType)
  game.post.depthOfField = null
  expect(frameDraws(game).map(({ target: bound }) => bound)).toEqual([target, null])
  expect(dispose).toHaveBeenCalledOnce()
  game.dispose()
})
