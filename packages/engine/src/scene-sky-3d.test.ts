// @vitest-environment happy-dom
// The sky of a 3D scene (issue #481): what it loads, what three gets for a background, and when it frees it.
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import type { FakeTextureBackend } from './assets/test-helpers.js'
import type { Game } from './game.js'
import { loadScene, type SceneJson, type SceneLightingJson, type SceneRegistry, type SceneSkyJson } from './scene.js'
import { ready3dGame, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeRendering } from './test-renderer.js'
import { renderFrame } from './test-sprite-batches.js'

use3dTestEnvironment()

/** Resolves what a Project does, and never what is resolved already, with no scene catalog registered. */
const REGISTRY: SceneRegistry = { components: {}, resolveAsset: (uri) => (uri.startsWith('src/art/') ? uri.slice('src/art'.length) : uri) }
const NIGHT = '/night.png'
const FACES = ['/px.png', '/nx.png', '/py.png', '/ny.png', '/pz.png', '/nz.png']
const KINDS = [
  { kind: 'an image', sky: { image: NIGHT }, urls: [NIGHT] },
  { kind: 'six faces', sky: { faces: FACES }, urls: FACES },
]

const under = (lighting?: SceneLightingJson): SceneJson => scene3d([], lighting ? { lighting } : {})

/** A Game whose first 3D scene already loaded the physics module, so only images are left to count as pending. */
async function settledGame(): Promise<{ game: Game; textures: FakeTextureBackend }> {
  const { game, textures } = await ready3dGame()
  loadScene(game, under(), REGISTRY)
  await game.assets.ready()
  return { game, textures }
}

/** Waits for the images asked for by now, and for the next frame to ask for its own, and draws them. */
async function settle(game: Game): Promise<void> {
  renderFrame(game)
  await game.assets.ready()
  renderFrame(game)
}

async function enter(game: Game, lighting?: SceneLightingJson): Promise<void> {
  loadScene(game, under(lighting), REGISTRY)
  await settle(game)
}

/** The texture of the sky the scene shows. */
function shownBy(game: Game): THREE.Texture {
  const { backgroundNode } = game.scene
  if (!(backgroundNode instanceof THREE.TextureNode)) throw new Error('the scene shows no sky')
  return backgroundNode.value
}

/** Asked for again, an image that was released loads again. */
async function expectReleased(game: Game, textures: FakeTextureBackend, urls: readonly string[]): Promise<void> {
  const before = textures.loadCalls.length
  await game.assets.preload([...urls])
  expect(textures.loadCalls.slice(before)).toEqual(urls)
}

it.each(KINDS)('shows the background color until all of $kind arrived, which Assets Ready counts as soon as loadScene returns', async ({ sky, urls }) => {
  const { game, textures } = await settledGame()
  const color = game.scene.background
  const late = urls.at(-1) ?? ''
  textures.hold(late)
  loadScene(game, under({ sky }), REGISTRY)
  expect(textures.loadCalls).toEqual(urls)
  expect(game.assets.status.pending).toBe(urls.length)
  await vi.waitFor(() => expect(game.assets.status.pending).toBe(1))
  renderFrame(game)
  expect(game.scene.backgroundNode).toBeUndefined()

  textures.release(late)
  await settle(game)
  expect(shownBy(game)).toMatchObject({ colorSpace: THREE.SRGBColorSpace, generateMipmaps: false, minFilter: THREE.LinearFilter })
  expect(game.scene.background).toBe(color)
  expect(textures.loadCalls).toEqual(urls)
  game.dispose()
})

it.each(KINDS)('keeps the background color when one of $kind fails, with one warning', async ({ sky, urls }) => {
  const { game, textures } = await settledGame()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const color = game.scene.background
  const missing = urls.at(-1) ?? ''
  textures.failUrl(missing)
  await enter(game, { sky })
  renderFrame(game)
  expect(game.scene.backgroundNode).toBeUndefined()
  expect(game.scene.background).toBe(color)
  expect(warn.mock.calls).toEqual([[`[waica] assets: failed to load "${missing}"`, expect.any(Error)]])
  game.dispose()
})

it('resolves the project paths a scene declares, and those a game gives it live, with the registry of the scene', async () => {
  const { game, textures } = await settledGame()
  const faces = FACES.map((url) => `src/art${url}`)
  await enter(game, { sky: { image: 'src/art/night.png' } })
  await enter(game, { sky: { faces } })
  expect(game.lighting.sky).toMatchObject({ faces })
  game.lighting.sky = { image: 'src/art/day.png' }
  await settle(game)
  expect(textures.loadCalls).toEqual([NIGHT, ...FACES, '/day.png'])
  expect(shownBy(game).image).toEqual({ width: 64, height: 64 })
  game.dispose()
})

it('asks for nothing until a sky has all of its images: with none, or with a side still missing', async () => {
  const { game, textures } = await settledGame()
  for (const sky of [{}, { image: '' }, { faces: [...FACES.slice(1), ''] }]) {
    await enter(game, { sky })
    expect(game.scene.backgroundNode).toBeUndefined()
  }
  expect(textures.loadCalls).toEqual([])
  game.dispose()
})

it.each(KINDS)('turns and gets brighter live on the same node, from $kind, and gives everything back when it goes', async ({ sky, urls }) => {
  const { game, textures } = await settledGame()
  await enter(game, { sky: { ...sky, rotation: 90, intensity: 0.5 } })
  const { scene } = game
  const { backgroundNode: node } = scene
  expect([scene.backgroundRotation.y, scene.backgroundIntensity]).toEqual([Math.PI / 2, 0.5])
  game.lighting.sky = { rotation: -180, intensity: 3 }
  renderFrame(game)
  expect([scene.backgroundRotation.y, scene.backgroundIntensity]).toEqual([-Math.PI, 3])
  expect(scene.backgroundNode).toBe(node)

  const disposed = vi.fn()
  shownBy(game).addEventListener('dispose', disposed)
  game.lighting.sky = null
  renderFrame(game)
  expect([scene.backgroundNode, scene.backgroundRotation.y, scene.backgroundIntensity]).toEqual([null, 0, 1])
  expect(disposed).toHaveBeenCalled()
  await expectReleased(game, textures, urls)
  game.dispose()
})

it('leaves alone what a game put behind the scene itself, and gives it back after a sky', async () => {
  const { game } = await settledGame()
  const { scene } = game
  const own = new THREE.Node()
  scene.backgroundNode = own
  scene.backgroundRotation.y = 1
  scene.backgroundIntensity = 2
  const behind = (): unknown[] => [scene.backgroundNode, scene.backgroundRotation.y, scene.backgroundIntensity]
  renderFrame(game)
  expect(behind()).toEqual([own, 1, 2])
  game.lighting.sky = { image: NIGHT }
  await settle(game)
  expect(scene.backgroundNode).not.toBe(own)
  game.lighting.sky = null
  renderFrame(game)
  expect(behind()).toEqual([own, 1, 2])
  game.dispose()
})

it('puts each of the faces on its side of the cube map, in the order three takes them', async () => {
  const { game } = await settledGame()
  await enter(game, { sky: { faces: FACES } })
  const cube = shownBy(game)
  if (!(cube instanceof THREE.CubeTexture)) throw new Error('expected a cube map')
  const sides: unknown[] = cube.images
  expect(sides).toHaveLength(6)
  FACES.forEach((url, side) => expect(sides[side], url).toBe(game.assets.texture(url).texture.image))
  expect(cube.version).toBeGreaterThan(0)
  game.dispose()
})

it.each([
  { wrong: 'one of the six is not square', width: 64, got: '64x64, 64x32' },
  { wrong: 'one of the six has another size', width: 32, got: '64x64, 32x32' },
])('keeps the background color when $wrong, with one warning', async ({ width, got }) => {
  const { game, textures } = await settledGame()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  textures.imageSize('/nz.png', width, 32)
  await enter(game, { sky: { faces: FACES } })
  for (let frame = 0; frame < 3; frame += 1) renderFrame(game)
  expect(game.scene.backgroundNode).toBeUndefined()
  expect(warn.mock.calls).toEqual([[`[waica] lighting.sky: the six images of a cube map must be square and of the same size; got ${got}`]])
  game.dispose()
})

it('loads the one face that changes live, shows the background color meanwhile, and frees the one it had', async () => {
  const { game, textures } = await settledGame()
  await enter(game, { sky: { faces: FACES } })
  const warn = vi.spyOn(console, 'warn')
  game.lighting.sky = { faces: [...FACES.slice(0, 5), '/moon.png'] }
  renderFrame(game)
  expect(game.scene.backgroundNode).toBeNull()
  await settle(game)
  expect(shownBy(game)).toBeInstanceOf(THREE.CubeTexture)
  expect(textures.loadCalls).toEqual([...FACES, '/moon.png'])
  await expectReleased(game, textures, ['/nz.png'])
  expect(warn).not.toHaveBeenCalled()
  game.dispose()
})

it('releases once, with no warning, an image that several faces repeat', async () => {
  const { game, textures } = await settledGame()
  const warn = vi.spyOn(console, 'warn')
  await enter(game, { sky: { faces: Array<string>(6).fill(NIGHT) } })
  expect(textures.loadCalls).toEqual([NIGHT])
  game.unloadScene()
  await expectReleased(game, textures, [NIGHT])
  expect(warn).not.toHaveBeenCalled()
  game.dispose()
})

it.each(KINDS)('stays as it is, loading nothing, when the scene that replaces its own declares it too, from $kind', async ({ sky, urls }) => {
  const { game, textures } = await settledGame()
  await enter(game, { sky })
  const { backgroundNode: node } = game.scene
  const disposed = vi.fn()
  shownBy(game).addEventListener('dispose', disposed)
  loadScene(game, under({ sky: { ...sky, intensity: 2 } }), REGISTRY)
  expect(game.scene.backgroundNode).toBe(node)
  expect(game.scene.backgroundIntensity).toBe(2)
  await settle(game)
  expect(game.scene.backgroundNode).toBe(node)
  expect(textures.loadCalls).toEqual(urls)
  expect(disposed).not.toHaveBeenCalled()
  game.dispose()
})

it.each(KINDS.flatMap(({ sky, urls, kind }) => [
  { sky, urls, kind, end: 'a scene without one', leave: (game: Game) => loadScene(game, under(), REGISTRY) },
  { sky, urls, kind, end: 'an unloadScene()', leave: (game: Game) => game.unloadScene() },
]))('goes with its scene at $end, and its images with it, from $kind', async ({ sky, urls, leave }) => {
  const { game, textures } = await settledGame()
  const color = game.scene.background
  await enter(game, { sky: { ...sky, rotation: 10, intensity: 2 } })
  leave(game)
  const { scene } = game
  expect([scene.backgroundNode, scene.backgroundRotation.y, scene.backgroundIntensity]).toEqual([null, 0, 1])
  expect(scene.background).toBe(color)
  await expectReleased(game, textures, urls)
  game.dispose()
})

it('is apart from the Environment Light: declaring one does not turn the other on', async () => {
  const { game } = await settledGame()
  await enter(game, { sky: { image: NIGHT } })
  expect(game.scene.environment).toBeNull()
  expect(fakeRendering.prefilters).toEqual([])
  await enter(game, { environment: { image: NIGHT } })
  expect(game.scene.environment).not.toBeNull()
  expect(game.scene.backgroundNode).toBeNull()
  game.dispose()
})

const SKY: SceneSkyJson = { image: NIGHT }

it.each<{ gone: string; drop: (game: Game) => void; left: (game: Game) => unknown }>([
  { gone: 'the sky', drop: (game) => { game.lighting.sky = null }, left: ({ scene }) => scene.environment },
  { gone: 'the Environment Light', drop: (game) => game.setSceneRender({ space: '3d', lighting: { sky: SKY } }), left: ({ scene }) => scene.backgroundNode },
])('loads the image it shares with the Environment Light once, and keeps it for the other when $gone goes', async ({ drop, left }) => {
  const { game, textures } = await settledGame()
  const warn = vi.spyOn(console, 'warn')
  await enter(game, { environment: { image: NIGHT }, sky: SKY })
  const shown = left(game)
  expect(shown).toBeTruthy()
  drop(game)
  renderFrame(game)
  expect(left(game)).toBe(shown)
  expect(textures.loadCalls).toEqual([NIGHT])

  game.unloadScene()
  await expectReleased(game, textures, [NIGHT])
  expect(warn).not.toHaveBeenCalled()
  game.dispose()
})

it('keeps the image they share from scene to scene while either of them declares it', async () => {
  const { game, textures } = await settledGame()
  const warn = vi.spyOn(console, 'warn')
  const environment = { image: NIGHT }
  for (const lighting of [{ environment, sky: SKY }, { sky: SKY }, { environment }, { environment, sky: SKY }]) {
    await enter(game, lighting)
    expect([Boolean(game.scene.environment), Boolean(game.scene.backgroundNode)]).toEqual(['environment' in lighting, 'sky' in lighting])
  }
  expect(textures.loadCalls).toEqual([NIGHT])
  await enter(game)
  await expectReleased(game, textures, [NIGHT])
  expect(warn).not.toHaveBeenCalled()
  game.dispose()
})
