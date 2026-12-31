// @vitest-environment happy-dom
// A 3D scene's Environment Light (issue #447): what it loads and prefilters, and when it frees it.
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import * as THREE from 'three/webgpu'
import { flush, type FakeTextureBackend } from './assets/test-helpers.js'
import { Sprite } from './components/sprite.js'
import type { Game } from './game.js'
import { loadScene, type SceneEntityJson, type SceneJson, type SceneLightingJson } from './scene.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { makeGame, renderFrame, spriteEntity, type BasicMesh } from './test-sprite-batches.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

const REGISTRY = registryOf({ Sprite })
const ROOM = '/room.png'
const YARD = '/yard.png'

/** A 3D scene with this environment, or without the block. */
function lit(environment?: SceneLightingJson['environment'], entities: SceneEntityJson[] = []): SceneJson {
  return scene3d(entities, environment ? { lighting: { environment } } : {})
}

/** A Game whose first 3D scene already loaded the physics module, so only images are left to count as pending. */
async function settledGame(): Promise<{ game: Game; textures: FakeTextureBackend }> {
  const { game, textures } = await ready3dGame()
  loadScene(game, lit(), REGISTRY)
  await game.assets.ready()
  return { game, textures }
}

/** Loads a scene, over the live one if there is any, waits for its images and draws a frame. */
async function enter(game: Game, scene: SceneJson): Promise<void> {
  loadScene(game, scene, REGISTRY)
  await game.assets.ready()
  renderFrame(game)
}

/** Every disposal, from now on, of the live environment's cube target and of the image it was made from. */
function watchDisposals(): string[] {
  const { source, target } = defined(fakeRendering.prefilters.at(-1), 'a prefiltered environment')
  const disposed: string[] = []
  if (target instanceof THREE.RenderTarget) target.addEventListener('dispose', () => disposed.push('target'))
  if (source instanceof THREE.Texture) source.addEventListener('dispose', () => disposed.push('image'))
  return disposed
}

const mapOf = (game: Game, name: string): THREE.Texture | null =>
  (defined(game.find(name)).node.children[0] as BasicMesh).material.map

it('builds nothing in a 3D scene without the block, nor in a 2D one that declares it', async () => {
  const { game, textures } = await settledGame()
  renderFrame(game)
  await enter(game, { waicaScene: 3, render: { lighting: { environment: { image: ROOM } } }, entities: [] })

  expect(textures.loadCalls).toEqual([])
  expect(fakeRendering.prefilters).toEqual([])
  expect(game.scene.environment).toBeNull()
  game.dispose()
})

it('leaves alone an environment the game put on the three scene itself', async () => {
  const { game } = await settledGame()
  const own = new THREE.CubeTexture()
  game.scene.environment = own
  renderFrame(game)
  expect(game.scene.environment).toBe(own)
  game.dispose()
})

it('loads its image once, which Assets Ready counts as soon as loadScene returns, and prefilters it once it arrived', async () => {
  const { game, textures } = await settledGame()
  textures.hold(ROOM)
  loadScene(game, lit({ image: ROOM, intensity: 2 }), REGISTRY)
  expect(textures.loadCalls).toEqual([ROOM])
  expect(game.assets.status.pending).toBe(1)
  renderFrame(game)
  expect(game.scene.environment).toBeNull()

  textures.release(ROOM)
  await game.assets.ready()
  renderFrame(game)
  renderFrame(game)

  expect(textures.loadCalls).toEqual([ROOM])
  expect(fakeRendering.prefilters).toHaveLength(1)
  const { source, target, disposed } = defined(fakeRendering.prefilters[0])
  expect(source).toMatchObject({ image: { width: 64, height: 64 }, colorSpace: THREE.SRGBColorSpace })
  expect(disposed).toBe(true)
  expect(game.scene.environment).toBe((target as THREE.CubeRenderTarget).texture)
  expect(game.scene.environmentIntensity).toBe(2)
  game.dispose()
})

it('lights with the neutral room without an image, and frees the generator and the room once prefiltered', async () => {
  const { game, textures } = await settledGame()
  const disposeRoom = vi.spyOn(RoomEnvironment.prototype, 'dispose')
  await enter(game, lit({}))

  expect(textures.loadCalls).toEqual([])
  expect(fakeRendering.prefilters).toHaveLength(1)
  expect(fakeRendering.prefilters[0]).toMatchObject({ source: { name: 'RoomEnvironment' }, disposed: true })
  expect(disposeRoom).toHaveBeenCalledTimes(1)
  expect(game.scene.environment).not.toBeNull()
  expect(game.scene.environmentIntensity).toBe(1)
  game.dispose()
})

it('waits for the renderer to prefilter', async () => {
  fakeRendering.init = 'pending'
  const game = makeGame()
  loadScene(game, lit({}), REGISTRY)
  renderFrame(game)
  expect(fakeRendering.prefilters).toEqual([])

  lastFakeRenderer().resolveInit('webgl2')
  await game.ready()
  renderFrame(game)
  expect(game.scene.environment).not.toBeNull()
  game.dispose()
})

it('draws without the environment when its image fails, with one warning', async () => {
  const { game, textures } = await settledGame()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  textures.failUrl(ROOM)
  await enter(game, lit({ image: ROOM }))
  const drawn = fakeRendering.draws.length
  renderFrame(game)

  expect(fakeRendering.draws.length).toBeGreaterThan(drawn)
  expect(game.scene.environment).toBeNull()
  expect(fakeRendering.prefilters).toEqual([])
  expect(warn).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledWith(`[waica] assets: failed to load "${ROOM}"`, expect.any(Error))
  game.dispose()
})

it('follows game.lighting.environment live without prefiltering again', async () => {
  const { game } = await settledGame()
  await enter(game, lit({}))
  const environment = game.scene.environment
  game.lighting.environment = { intensity: 2.5 }
  renderFrame(game)

  expect(game.scene.environmentIntensity).toBe(2.5)
  expect(game.scene.environment).toBe(environment)
  expect(fakeRendering.prefilters).toHaveLength(1)
  game.dispose()
})

it('frees everything at unloadScene() with no frame after it, also when a sprite of the scene showed the image', async () => {
  const { game, textures } = await settledGame()
  const warn = vi.spyOn(console, 'warn')
  await enter(game, lit({ image: ROOM, intensity: 2 }, [spriteEntity('Poster', { texture: ROOM })]))
  const disposed = watchDisposals()

  game.unloadScene()

  expect(disposed).toEqual(['target', 'image'])
  expect(game.scene.environment).toBeNull()
  expect(game.scene.environmentIntensity).toBe(1)
  // The cache forgot it: asked for again, it loads again.
  await game.assets.preload([ROOM])
  expect(textures.loadCalls).toEqual([ROOM, ROOM])
  expect(warn).not.toHaveBeenCalled()
  game.dispose()
})

it('frees everything at dispose()', async () => {
  const { game } = await settledGame()
  await enter(game, lit({ image: ROOM }))
  const disposed = watchDisposals()
  game.dispose()
  expect(disposed).toEqual(['target', 'image'])
})

it('keeps the environment when the scene that replaces it declares the same image', async () => {
  const { game, textures } = await settledGame()
  await enter(game, lit({ image: ROOM }))
  const environment = game.scene.environment
  const disposed = watchDisposals()
  await enter(game, lit({ image: ROOM, intensity: 3 }))

  expect(textures.loadCalls).toEqual([ROOM])
  expect(fakeRendering.prefilters).toHaveLength(1)
  expect(disposed).toEqual([])
  expect(game.scene.environment).toBe(environment)
  expect(game.scene.environmentIntensity).toBe(3)
  game.dispose()
})

it.each([
  { next: 'another image', environment: { image: YARD } },
  { next: 'the neutral room', environment: {} },
  { next: 'no environment', environment: undefined },
])('frees the environment when the scene that replaces it declares $next', async ({ environment }) => {
  const { game, textures } = await settledGame()
  await enter(game, lit({ image: ROOM }))
  const old = game.scene.environment
  const disposed = watchDisposals()
  await enter(game, lit(environment))

  expect(disposed).toEqual(['target', 'image'])
  expect(game.scene.environment).not.toBe(old)
  expect(game.scene.environment === null).toBe(environment === undefined)
  await game.assets.preload([ROOM])
  expect(textures.loadCalls.filter((url) => url === ROOM)).toHaveLength(2)
  game.dispose()
})

it('keeps the image a sprite of the next scene shows, as that sprite showed it before', async () => {
  const { game, textures } = await settledGame()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const poster = spriteEntity('Poster', { texture: ROOM })
  await enter(game, lit({ image: ROOM }, [poster]))
  const shown = defined(mapOf(game, 'Poster'))
  const disposeShown = vi.fn()
  shown.addEventListener('dispose', disposeShown)
  const disposed = watchDisposals()
  await enter(game, lit(undefined, [poster]))

  expect(disposed).toEqual(['target', 'image'])
  expect(mapOf(game, 'Poster')).toBe(shown)
  expect(disposeShown).not.toHaveBeenCalled()
  expect(textures.loadCalls).toEqual([ROOM])
  // Accepted: release() says it kept the image, though the game never called it.
  expect(warn).toHaveBeenCalledTimes(1)
  expect(warn.mock.calls[0]?.[0]).toContain('is still in use')
  game.dispose()
})

it('frees the old environment when setSceneRender changes or drops it with no unload', async () => {
  const { game } = await settledGame()
  await enter(game, lit({ image: ROOM }))
  const room = watchDisposals()
  game.setSceneRender({ space: '3d', lighting: { environment: { image: YARD } } })
  expect(room).toEqual(['target', 'image'])
  expect(game.scene.environment).toBeNull()

  await game.assets.ready()
  renderFrame(game)
  expect(game.scene.environment).not.toBeNull()
  const yard = watchDisposals()
  game.setSceneRender({ space: '3d' })
  expect(yard).toEqual(['target', 'image'])
  expect(game.scene.environment).toBeNull()
  game.dispose()
})

it('leaves nothing pending nor on the scene when it unloads while the image loads', async () => {
  const { game, textures } = await settledGame()
  textures.hold(ROOM)
  loadScene(game, lit({ image: ROOM }), REGISTRY)
  game.unloadScene()
  expect(game.assets.status.pending).toBe(0)

  textures.release(ROOM)
  await flush()
  renderFrame(game)
  expect(game.scene.environment).toBeNull()
  expect(fakeRendering.prefilters).toEqual([])
  game.dispose()
})
