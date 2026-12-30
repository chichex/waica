// @vitest-environment happy-dom
// game.assets.release() against everything that draws a texture (issue #409).
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from '../component.js'
import { AnimatedSprite } from '../components/animated-sprite.js'
import { ParticleEmitter } from '../components/particle-emitter.js'
import { Sprite } from '../components/sprite.js'
import { Tilemap } from '../components/tilemap.js'
import type { Entity } from '../entity.js'
import { fakeRendering } from '../test-renderer.js'
import { basic, drawnMeshes, readyGame, renderFrame, useSpriteBatchTestEnvironment } from '../test-sprite-batches.js'
import { defined, match } from '../test-support.js'
import { FakeTextureBackend } from './test-helpers.js'

useSpriteBatchTestEnvironment()

const SHEET = '/sheet.png'
const MAP = { texture: SHEET, mapWidth: 1, mapHeight: 1, cells: [0] }

/** Everything that draws a texture of game.assets, each with the scene's `render.batch`. */
const USERS: readonly { name: string; batch: boolean; add: (entity: Entity) => unknown }[] = [
  { name: 'Sprite', batch: true, add: (entity) => entity.add(Sprite, { texture: SHEET }) },
  { name: 'Sprite with batching off', batch: false, add: (entity) => entity.add(Sprite, { texture: SHEET }) },
  { name: 'AnimatedSprite', batch: true, add: (entity) => entity.add(AnimatedSprite, { texture: SHEET, cols: 4, rows: 2 }) },
  { name: 'AnimatedSprite with batching off', batch: false, add: (entity) => entity.add(AnimatedSprite, { texture: SHEET }) },
  { name: 'Tilemap', batch: true, add: (entity) => entity.add(Tilemap, MAP) },
  { name: 'Tilemap with a Tall Tile', batch: true, add: (entity) => entity.add(Tilemap, { ...MAP, tallTiles: [{ tile: 0, height: 1 }] }) },
  { name: 'ParticleEmitter', batch: true, add: (entity) => entity.add(ParticleEmitter, { texture: SHEET }) },
]

for (const { name, batch, add } of USERS) {
  it(`keeps the texture of a live ${name} and warns, then frees it once it is destroyed, with its scene still loaded`, async () => {
    const backend = new FakeTextureBackend()
    const game = await readyGame(backend)
    game.setSceneRender({ batch })
    const entity = game.spawn('User')
    add(entity)
    await game.assets.ready()
    renderFrame(game)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

    game.assets.release([SHEET])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(match.stringContaining(`"${SHEET}" is still in use`))
    expect(dispose).not.toHaveBeenCalled()

    entity.destroy()
    game.assets.release([SHEET])
    expect(warn).toHaveBeenCalledTimes(1)
    // Every clone and the base, each once: nothing of the image stays on the GPU.
    const disposed = dispose.mock.instances as THREE.Texture[]
    expect(new Set(disposed).size).toBe(disposed.length)
    expect(disposed.length).toBeGreaterThan(1)
    await game.assets.preload([SHEET])
    expect(backend.loadCalls).toEqual([SHEET, SHEET])
    game.dispose()
  })
}

it('keeps a prepared texture while a default emitter draws it, and prepared once it is gone, until release() (issue #428)', async () => {
  const game = await readyGame()
  await game.assets.prepare([SHEET], { pixelArt: false })
  const prepared = defined(fakeRendering.uploads[0]) as THREE.Texture
  const dispose = vi.spyOn(prepared, 'dispose')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const dust = game.spawn('Dust')
  dust.add(ParticleEmitter, { texture: SHEET }).emit(1)
  expect(drawnMeshes(game).map((mesh) => basic(mesh.material).map?.id)).toEqual([prepared.id])

  game.assets.release([SHEET])
  expect(warn).toHaveBeenCalledWith(match.stringContaining(`"${SHEET}" is still in use`))
  dust.destroy()
  expect(dispose).not.toHaveBeenCalled()

  game.assets.release([SHEET])
  expect(dispose).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledTimes(1)
  game.dispose()
})

/** Leaves smoke behind when it is destroyed, by its scene's unload too. */
class Fire extends Component {
  static override componentName = 'Fire'
  override onDestroy(): void {
    this.game.spawn('Smoke').add(ParticleEmitter, { texture: SHEET }).emit(1)
  }
}

it('keeps the texture of an emitter that an onDestroy left past unloadScene(), and frees it once that one is gone (issue #428)', async () => {
  const game = await readyGame()
  await game.assets.preload([SHEET])
  game.spawn('Fire').add(Fire)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

  game.unloadScene()
  game.assets.release([SHEET])
  expect(warn).toHaveBeenCalledWith(match.stringContaining(`"${SHEET}" is still in use`))
  expect(dispose).not.toHaveBeenCalled()

  const [smoke] = drawnMeshes(game).map((mesh) => basic(mesh.material).map)
  defined(game.find('Smoke')).destroy()
  expect(dispose.mock.instances).toEqual([defined(smoke)])
  game.assets.release([SHEET])
  expect(warn).toHaveBeenCalledTimes(1)
  game.dispose()
})

it('draws a sprite of a released image from its new load', async () => {
  const backend = new FakeTextureBackend()
  const game = await readyGame(backend)
  const first = game.spawn('First')
  first.add(Sprite, { texture: SHEET })
  await game.assets.ready()
  first.destroy()
  game.assets.release([SHEET])

  game.spawn('Second').add(Sprite, { texture: SHEET })
  await game.assets.ready()

  expect(backend.loadCalls).toEqual([SHEET, SHEET])
  expect(game.assets.status).toEqual({ pending: 0, loaded: 2, failed: 0 })
  game.dispose()
})
