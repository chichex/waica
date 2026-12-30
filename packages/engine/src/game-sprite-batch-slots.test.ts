// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { flush } from './assets/test-helpers.js'
import { Sprite } from './components/sprite.js'
import type { Game } from './game.js'
import { loadScene } from './scene.js'
import type { SpriteBatchKey } from './sprite-batch.js'
import { spriteBatchesOf, type SpriteBatches } from './sprite-batches.js'
import { fakeRendering } from './test-renderer.js'
import { defined } from './test-support.js'
import {
  basic,
  readyGame,
  materials,
  meshes,
  onlyRun,
  REGISTRY,
  renderFrame,
  runMeshes,
  scene,
  spriteEntity,
  useSpriteBatchTestEnvironment,
} from './test-sprite-batches.js'

useSpriteBatchTestEnvironment()

function spawnSprites(game: Game, count: number, prefix: string): void {
  for (let i = 0; i < count; i += 1) game.spawn(`${prefix}${i}`).add(Sprite, { texture: '/hero.png' })
}

it('reuses freed slots: spawn 100, destroy 50, spawn 50 keeps the capacity and every GPU object (CA-4)', async () => {
  const game = await readyGame()
  spawnSprites(game, 100, 'A')
  await flush()
  renderFrame(game)
  const run = onlyRun(game)
  const geometry = run.geometry
  const before = materials(game)
  expect(run.instanceMatrix.count).toBe(128)

  for (const entity of game.entities.slice(0, 50)) entity.destroy()
  spawnSprites(game, 50, 'B')
  renderFrame(game)

  expect(onlyRun(game)).toBe(run)
  expect(onlyRun(game).geometry).toBe(geometry)
  expect(onlyRun(game).instanceMatrix.count).toBe(128)
  expect(onlyRun(game).count).toBe(100)
  expect(materials(game)).toEqual(before)
  game.dispose()
})

it('grows exactly once when a spawn passes the capacity (CA-4)', async () => {
  const game = await readyGame()
  spawnSprites(game, 16, 'A')
  await flush()
  renderFrame(game)
  const first = onlyRun(game)
  expect(first.instanceMatrix.count).toBe(16)
  const disposeGeometry = vi.spyOn(first.geometry, 'dispose')

  spawnSprites(game, 1, 'B')
  renderFrame(game)
  const grown = onlyRun(game)
  renderFrame(game)

  expect(grown).not.toBe(first)
  expect(grown.instanceMatrix.count).toBe(32)
  expect(onlyRun(game)).toBe(grown)
  expect(disposeGeometry).toHaveBeenCalledTimes(1)
  game.dispose()
})

it('starts every buffer at 16 slots and never shrinks during the scene (CA-4)', async () => {
  const game = await readyGame()
  spawnSprites(game, 3, 'A')
  await flush()
  renderFrame(game)
  expect(onlyRun(game).instanceMatrix.count).toBe(16)

  spawnSprites(game, 40, 'B')
  renderFrame(game)
  for (const entity of game.entities.slice(0, 40)) entity.destroy()
  renderFrame(game)

  expect(onlyRun(game).instanceMatrix.count).toBe(64)
  expect(onlyRun(game).count).toBe(3)
  game.dispose()
})

for (const release of ['unloadScene', 'dispose'] as const) {
  it(`releases every batch resource at ${release} (CA-4)`, async () => {
    const game = await readyGame()
    loadScene(game, scene([spriteEntity('A', { texture: '/hero.png' }), spriteEntity('B', { layer: 1 })]), REGISTRY)
    await flush()
    renderFrame(game)
    const runs = runMeshes(game)
    expect(runs).toHaveLength(2)
    const spies = runs.flatMap((run) => [
      vi.spyOn(run, 'dispose'),
      vi.spyOn(run.geometry, 'dispose'),
      vi.spyOn(basic(run.material), 'dispose'),
    ])
    const map = vi.spyOn(defined(basic(defined(runs[0]).material).map), 'dispose')

    game[release]()

    for (const spy of [...spies, map]) expect(spy).toHaveBeenCalledTimes(1)
    expect(meshes(game)).toEqual([])
    if (release === 'unloadScene') game.dispose()
  })
}

/** Prepares /hero.png as spawnSprites draws it and returns the mesh its shader was compiled with. */
async function prepareHero(game: Game): Promise<THREE.InstancedMesh> {
  await game.assets.prepare(['/hero.png'], { pixelArt: false })
  return defined(fakeRendering.compiles[0]).object as THREE.InstancedMesh
}

it('keeps a prepared batch past unloadScene(): the next scene draws with its material and texture, however long or split its runs (issue #409)', async () => {
  const game = await readyGame()
  const prepared = await prepareHero(game)
  const freed = [vi.spyOn(prepared, 'dispose'), vi.spyOn(prepared.geometry, 'dispose'), vi.spyOn(basic(prepared.material), 'dispose')]
  const map = defined(basic(prepared.material).map)
  freed.push(vi.spyOn(map, 'dispose'))

  spawnSprites(game, 3, 'A')
  renderFrame(game)
  const run = vi.spyOn(onlyRun(game), 'dispose')
  game.unloadScene()
  // The scene's own run mesh goes with it.
  expect(run).toHaveBeenCalledTimes(1)

  // 20 in a row outgrow the first buffer; the other two are split off by a sprite of another key.
  spawnSprites(game, 20, 'B')
  game.spawn('Between').add(Sprite, { layer: 1 })
  for (const name of ['C', 'D']) game.spawn(name).add(Sprite, { texture: '/hero.png', layer: 2 })
  renderFrame(game)
  const drawn = runMeshes(game).filter((mesh) => mesh.material === prepared.material)
  expect(drawn.map((mesh) => mesh.count).sort((a, b) => a - b)).toEqual([2, 20])
  expect(basic(prepared.material).map).toBe(map)
  // The compiled mesh is never one of the runs, so growing them never frees the shader.
  expect(drawn).not.toContain(prepared)
  for (const spy of freed) expect(spy).not.toHaveBeenCalled()
  expect(fakeRendering.uploads).toEqual([map])
  game.dispose()
})

for (const end of ['release', 'dispose'] as const) {
  it(`frees a prepared batch at ${end}() (issue #409)`, async () => {
    const game = await readyGame()
    const prepared = await prepareHero(game)
    const material = basic(prepared.material)
    const spies = [
      vi.spyOn(prepared, 'dispose'),
      vi.spyOn(prepared.geometry, 'dispose'),
      vi.spyOn(material, 'dispose'),
      vi.spyOn(defined(material.map), 'dispose'),
    ]
    game.unloadScene()
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()

    if (end === 'release') game.assets.release(['/hero.png'])
    else game.dispose()

    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
    if (end === 'release') game.dispose()
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })
}

/** The key spawnSprites draws with. */
const HERO: SpriteBatchKey = { texture: '/hero.png', pixelArt: false, shape: 'rectangle' }

function batchesOf(game: Game): SpriteBatches {
  return defined(spriteBatchesOf(game), 'the Sprite Batches of the Game')
}

it('lends every hold of a key the texture its batched sprites draw, and another one for the other pixelArt (issue #428)', async () => {
  const game = await readyGame()
  const batches = batchesOf(game)
  const holds = [batches.hold(HERO), batches.hold(HERO)]
  const pixelArt = batches.hold({ ...HERO, pixelArt: true })
  spawnSprites(game, 1, 'A')
  await flush()
  renderFrame(game)

  const drawn = basic(onlyRun(game).material).map
  expect(drawn).toBeInstanceOf(THREE.Texture)
  for (const hold of holds) expect(hold.texture).toBe(drawn)
  expect(drawn).toMatchObject({ magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter })
  expect(pixelArt.texture).not.toBe(drawn)
  expect(pixelArt.texture).toMatchObject({ magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter })
  game.dispose()
})

it('frees a texture that only holds used with the last of them, each release counted once (issue #428)', async () => {
  const game = await readyGame()
  const batches = batchesOf(game)
  const [first, second] = [batches.hold(HERO), batches.hold(HERO)]
  const dispose = vi.spyOn(defined(first.texture), 'dispose')

  first.release()
  first.release()
  expect(dispose).not.toHaveBeenCalled()

  second.release()
  second.release()
  expect(dispose).toHaveBeenCalledTimes(1)
  expect(batches.hold(HERO).texture).not.toBe(first.texture)
  game.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
})

it.each(['prepared', 'drawn'] as const)('keeps the texture of a %s batch past its last hold, until it is released (issue #428)', async (use) => {
  const game = await readyGame()
  if (use === 'prepared') await prepareHero(game)
  else {
    spawnSprites(game, 1, 'A')
    await flush()
    renderFrame(game)
    defined(game.entities[0]).destroy()
  }
  const hold = batchesOf(game).hold(HERO)
  const dispose = vi.spyOn(defined(hold.texture), 'dispose')

  hold.release()
  expect(dispose).not.toHaveBeenCalled()

  game.assets.release(['/hero.png'])
  expect(dispose).toHaveBeenCalledTimes(1)
  game.dispose()
})

it('keeps a texture still held at unloadScene() for the next scene too, and frees it with its last hold (issue #428)', async () => {
  const game = await readyGame()
  const batches = batchesOf(game)
  const survivor = batches.hold(HERO)
  spawnSprites(game, 1, 'A')
  await flush()
  renderFrame(game)
  const run = vi.spyOn(onlyRun(game), 'dispose')
  const dispose = vi.spyOn(defined(survivor.texture), 'dispose')

  game.unloadScene()
  // The sprites' run mesh goes with their scene, the texture does not.
  expect(run).toHaveBeenCalledTimes(1)
  expect(dispose).not.toHaveBeenCalled()

  const next = batches.hold(HERO)
  expect(next.texture).toBe(survivor.texture)
  next.release()
  expect(dispose).not.toHaveBeenCalled()
  survivor.release()
  expect(dispose).toHaveBeenCalledTimes(1)
  game.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
})

it('frees a held texture once at dispose(), and its late release leaves the next batch of the key alone (issue #428)', async () => {
  const game = await readyGame()
  const batches = batchesOf(game)
  const old = batches.hold(HERO)
  const disposeOld = vi.spyOn(defined(old.texture), 'dispose')
  batches.dispose()
  expect(disposeOld).toHaveBeenCalledTimes(1)
  const next = batches.hold(HERO)
  const disposeNext = vi.spyOn(defined(next.texture), 'dispose')

  old.release()

  expect(disposeOld).toHaveBeenCalledTimes(1)
  expect(disposeNext).not.toHaveBeenCalled()
  expect(batches.hold(HERO).texture).toBe(next.texture)
  game.dispose()
  expect(disposeNext).toHaveBeenCalledTimes(1)
  next.release()
  expect(disposeNext).toHaveBeenCalledTimes(1)
})

it('sizes each run by its own length when one key draws as many interleaved runs (review: O(N) instance memory)', async () => {
  const game = await readyGame()
  // 20 sprites of /a.png alternate in depth with 20 of /b.png: each key draws as 20 one-sprite runs.
  for (let i = 0; i < 40; i += 1) {
    game.spawn(`S${i}`).add(Sprite, { texture: i % 2 === 0 ? '/a.png' : '/b.png', layer: i * 0.1 })
  }
  await flush()
  renderFrame(game)
  const runs = runMeshes(game)
  expect(runs).toHaveLength(40)
  // One-sprite runs keep the 16-instance minimum, never the key's whole membership times its runs.
  expect(runs.map((run) => run.instanceMatrix.count)).toEqual(Array.from({ length: 40 }, () => 16))
  const geometries = new Set(runs.map((run) => run.geometry))

  renderFrame(game)

  // A frame with the same runs reuses every pooled mesh and geometry.
  expect(new Set(runMeshes(game))).toEqual(new Set(runs))
  expect(new Set(runMeshes(game).map((run) => run.geometry))).toEqual(geometries)
  game.dispose()
})
