// @vitest-environment happy-dom
// game.assets.prepare() (issue #409): what it uploads and compiles, and when it does neither.
import * as THREE from 'three/webgpu'
import { expect, expectTypeOf, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { AnimatedSprite } from '../components/animated-sprite.js'
import { ParticleEmitter } from '../components/particle-emitter.js'
import { Sprite } from '../components/sprite.js'
import { Tilemap } from '../components/tilemap.js'
import { fakeRendering, lastFakeRenderer } from '../test-renderer.js'
import { basic, drawnMeshes, makeGame, onlyRun, readyGame, renderFrame, useSpriteBatchTestEnvironment } from '../test-sprite-batches.js'
import { match } from '../test-support.js'
import type { AssetLoader } from './asset-loader.js'
import { FakeTextureBackend, flush } from './test-helpers.js'

useSpriteBatchTestEnvironment()

const SHEET = '/sheet.png'
const PIXEL_ART = { pixelArt: true }

/** Holds every compile from now on; the returned function lets them settle. */
function holdCompiles(): () => void {
  let open = (): void => {}
  fakeRendering.compileGate = new Promise<void>((resolve) => {
    open = resolve
  })
  return open
}

/** Nothing reached the GPU. */
function expectNothingPrepared(): void {
  expect(fakeRendering.uploads).toEqual([])
  expect(fakeRendering.compiles).toEqual([])
}

it.each([
  { pixelArt: true, filter: THREE.NearestFilter },
  { pixelArt: false, filter: THREE.LinearFilter },
])('uploads the very texture a sprite with pixelArt $pixelArt then draws, and compiles its shader', async ({ pixelArt, filter }) => {
  const game = await readyGame()

  await game.assets.prepare([SHEET], { pixelArt })

  expect(fakeRendering.uploads).toHaveLength(1)
  expect(fakeRendering.uploads[0]).toMatchObject({ magFilter: filter, image: { width: 64, height: 64 } })
  const [compile] = fakeRendering.compiles
  game.spawn('Hero').add(Sprite, { texture: SHEET, pixelArt })
  renderFrame(game)
  const run = onlyRun(game)
  expect(basic(run.material).map).toBe(fakeRendering.uploads[0])
  expect((compile?.object as THREE.InstancedMesh).material).toBe(run.material)
  game.dispose()
})

it.each([true, false])('uploads the very texture that sprites with batching off, tilemaps and particles with pixelArt %s draw (issue #428)', async (pixelArt) => {
  const game = await readyGame()
  await game.assets.prepare([SHEET], { pixelArt })
  game.setSceneRender({ batch: false })
  const art = { texture: SHEET, pixelArt }

  game.spawn('Still').add(Sprite, art)
  game.spawn('Round').add(Sprite, { ...art, shape: 'circle' })
  game.spawn('Walker').add(AnimatedSprite, art)
  game.spawn('Floor').add(Tilemap, { ...art, mapWidth: 1, mapHeight: 1, cells: [0] })
  game.spawn('Dust').add(ParticleEmitter, art).emit(1)

  const maps = drawnMeshes(game).map((mesh) => basic(mesh.material).map)
  expect(maps).toHaveLength(5)
  for (const map of maps) expect(map).toBe(fakeRendering.uploads[0])
  game.dispose()
})

it('takes pixelArt as a required option: Sprite and AnimatedSprite have opposite defaults', () => {
  expectTypeOf<Parameters<AssetLoader['prepare']>[1]>().toEqualTypeOf<{ pixelArt: boolean }>()
})

it('waits for the renderer before it uploads or compiles anything', async () => {
  fakeRendering.init = 'pending'
  const game = makeGame()
  const prepared = game.assets.prepare([SHEET], PIXEL_ART)
  await flush()
  expect(game.assets.status).toEqual({ pending: 0, loaded: 1, failed: 0 })
  expectNothingPrepared()

  lastFakeRenderer().resolveInit('webgl2')
  await prepared

  expect(fakeRendering.uploads).toHaveLength(1)
  expect(fakeRendering.compiles.length).toBeGreaterThan(0)
  game.dispose()
})

it('prepares nothing with a renderer that failed: game.ready() is what reports it', async () => {
  fakeRendering.init = new Error('no GPU')
  const game = makeGame()
  await game.assets.prepare([SHEET], PIXEL_ART)
  expectNothingPrepared()
  await expect(game.ready()).rejects.toThrow('No Render Backend could initialize')
})

it('leaves an image that fails to the failure rule: one warning and nothing prepared', async () => {
  const backend = new FakeTextureBackend()
  backend.failUrl(SHEET)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const game = await readyGame(backend)
  await game.assets.prepare([SHEET], PIXEL_ART)
  expect(warn).toHaveBeenCalledTimes(1)
  expectNothingPrepared()
  game.dispose()
})

it.each(['release', 'dispose'] as const)('prepares nothing when a %s comes while the image loads', async (end) => {
  const backend = new FakeTextureBackend()
  backend.hold(SHEET)
  const game = await readyGame(backend)
  const prepared = game.assets.prepare([SHEET], PIXEL_ART)

  if (end === 'release') game.assets.release([SHEET])
  else game.dispose()
  backend.release(SHEET)
  await prepared

  expectNothingPrepared()
  // Not asked for again behind the game's back.
  expect(backend.loadCalls).toEqual([SHEET])
  if (end === 'release') game.dispose()
})

it('ends when the image it waits for is released, though that image never arrives', async () => {
  const backend = new FakeTextureBackend()
  backend.hold(SHEET)
  const game = await readyGame(backend)
  const prepared = game.assets.prepare([SHEET], PIXEL_ART)

  game.assets.release([SHEET])

  await expect(prepared).resolves.toBeUndefined()
  expectNothingPrepared()
  game.dispose()
})

it('counts as in use while it compiles: release() warns and frees nothing, and works without a warning afterwards', async () => {
  const game = await readyGame()
  const open = holdCompiles()
  const prepared = game.assets.prepare([SHEET], PIXEL_ART)
  await flush()
  expect(fakeRendering.compiles).toHaveLength(1)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

  game.assets.release([SHEET])
  expect(warn).toHaveBeenCalledWith(match.stringContaining('is still in use'))
  expect(dispose).not.toHaveBeenCalled()

  open()
  await prepared
  game.assets.release([SHEET])
  expect(warn).toHaveBeenCalledTimes(1)
  // The prepared clone and the base.
  expect(dispose.mock.instances).toHaveLength(2)
  expect(dispose.mock.instances).toContain(fakeRendering.uploads[0])
  game.dispose()
})

it('settles without an error when the Game is disposed while it compiles, even if the compile never does', async () => {
  const game = await readyGame()
  holdCompiles()
  const prepared = game.assets.prepare([SHEET, '/next.png'], PIXEL_ART)
  await flush()
  expect(fakeRendering.compiles).toHaveLength(1)

  game.dispose()

  await expect(prepared).resolves.toBeUndefined()
  expect(fakeRendering.compiles).toHaveLength(1)
})

it('compiles one image at a time, however many calls ask at once: overlapping compiles break three', async () => {
  const game = await readyGame()
  await Promise.all([
    game.assets.prepare(['/a.png', '/b.png'], PIXEL_ART),
    game.assets.prepare(['/c.png'], { pixelArt: false }),
  ])
  expect(fakeRendering.uploads).toHaveLength(3)
  expect(new Set(fakeRendering.compiles.map((compile) => compile.object)).size).toBe(3)
  game.dispose()
})

it('preload() alone uploads and compiles nothing', async () => {
  const game = await readyGame()
  await game.assets.preload([SHEET])
  expectNothingPrepared()
  game.dispose()
})
