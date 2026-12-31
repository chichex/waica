// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { swayOf } from '../model-wind.js'
import { boxMesh, ShapedModels } from '../physics-3d/test-model-collider.js'
import { loadScene } from '../scene.js'
import { meshesUnder, ready3dGame, registryOf, scene3d, use3dTestEnvironment, type Game3d } from '../test-game-3d.js'
import { copyMeshes } from '../test-model-copies.js'
import { defined } from '../test-support.js'
import { Model } from './model.js'

// Issue #490, ADR 0083: a game draws a Model with a material of its own.

use3dTestEnvironment()

/** A box of each of these materials, whose geometry has tangents. */
const boxesOf = (...names: string[]) => (): THREE.Object3D[] => names.map((name) => {
  const mesh = Object.assign(boxMesh([1, 1, 1]), { material: new THREE.MeshStandardMaterial({ name }) })
  mesh.geometry.setAttribute('tangent', new THREE.BufferAttribute(new Float32Array(96), 4))
  return mesh
})

const FILES = { '/tree.glb': boxesOf('bark', 'leaves'), '/far.glb': boxesOf('leaves'), '/rock.glb': boxesOf('stone', 'moss') }
const TREE = { src: '/tree.glb' }
const REGISTRY = registryOf({ Model })

/** An empty 3D scene whose files wait to be released. */
async function emptyStage(): Promise<Game3d> {
  const models = new ShapedModels(FILES)
  const built = await ready3dGame(undefined, undefined, { models })
  loadScene(built.game, scene3d([]), REGISTRY)
  return { ...built, models }
}

/** A Model of that scene, before its files arrive. */
const modelWith = ({ game }: Game3d, props: Partial<Model>): Model => game.spawn('Thing').add(Model, props)

const drawnWith = (model: Model): THREE.Material[] => meshesUnder(defined(model.root)).flatMap(({ material }) => material)

/** A material of the game's, watched: `freed` says how many times it was disposed. */
function gameMaterial(name: string): { material: THREE.MeshBasicNodeMaterial; freed: () => number } {
  const material = new THREE.MeshBasicNodeMaterial()
  material.name = name
  let count = 0
  material.addEventListener('dispose', () => { count += 1 })
  return { material, freed: () => count }
}

describe('Model.setMaterial (issue #490)', () => {
  it.each(['before', 'after'])('draws all of the file with it, or one material by its name, given %s the file arrives', async (when) => {
    const built = await emptyStage()
    const [{ material: wet }, { material: glow }] = [gameMaterial('wet'), gameMaterial('glow')]
    const model = modelWith(built, { ...TREE, lighter: [{ src: '/far.glb', from: 30 }] })
    if (when === 'after') await built.game.assets.ready()

    model.setMaterial(glow, 'leaves')
    if (when === 'before') await built.game.assets.ready()
    expect(drawnWith(model).map(({ name }) => name)).toEqual(['bark', 'glow', 'glow'])
    // The one with a name wins, whichever came last.
    model.setMaterial(wet)
    expect(drawnWith(model)).toEqual([wet, glow, glow])
    expect(drawnWith(model)[0]).toBe(wet)
  })

  it('stays through another file, and other copies of it', async () => {
    const built = await emptyStage()
    const [{ material: wet }, { material: glow }] = [gameMaterial('wet'), gameMaterial('glow')]
    const model = modelWith(built, TREE)
    model.setMaterial(wet)
    model.setMaterial(glow, 'moss')
    model.src = '/rock.glb'
    await built.game.assets.ready()
    expect(drawnWith(model).map(({ name }) => name)).toEqual(['wet', 'glow'])
  })
})

describe('Model.setMaterial beside the other fields (issue #490)', () => {
  it('gives the copies that very material, in what the camera draws and in what casts their shadow, also for a file with tangents', async () => {
    const built = await emptyStage()
    const { material: wet } = gameMaterial('wet')
    const model = modelWith(built, { ...TREE, copies: '0 0 0 0 0 0 1 1 1' })
    model.setMaterial(wet, 'leaves')
    await built.game.assets.ready()
    const { seen, casting } = copyMeshes(model.root)
    for (const meshes of [seen, casting]) {
      expect(meshes.map(({ material }) => (material as THREE.Material).name)).toEqual(['bark', 'wet'])
      expect(meshes[1]?.material).toBe(wet)
    }
  })

  it('keeps the wind out of it, which goes on moving the others', async () => {
    const built = await emptyStage()
    const { material: wet } = gameMaterial('wet')
    const model = modelWith(built, { ...TREE, wind: 0.3 })
    model.setMaterial(wet, 'bark')
    await built.game.assets.ready()
    expect(meshesUnder(defined(model.root)).map((mesh) => swayOf(mesh) !== null)).toEqual([false, true])
    expect([drawnWith(model)[0] === wet, wet.positionNode]).toEqual([true, null])
  })

  it('warns once of a name that a file has not', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const built = await emptyStage()
    const model = modelWith(built, { ...TREE, lighter: [{ src: '/far.glb', from: 30 }] })
    model.setMaterial(gameMaterial('wet').material, 'bark')
    await built.game.assets.ready()
    model.setMaterial(gameMaterial('dry').material, 'bark')
    expect(warn.mock.calls).toEqual([['[waica] "Thing": "/far.glb" has no material named "bark" for setMaterial to replace']])
  })
})

describe('Model.setMaterial on a basic shape (issue #490)', () => {
  it.each([['', 'before'], ['0 0 0 0 0 0 1 1 1;4 0 0 0 0 0 1 1 1', 'after']])('draws it whole, and a name says nothing of it (copies "%s")', async (copies, when) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game } = await emptyStage()
    const { material: wet } = gameMaterial('wet')
    const model = when === 'before' ? new Model() : game.spawn('Thing').add(Model, { shape: 'plane', copies })
    model.setMaterial(gameMaterial('glow').material, 'leaves')
    model.setMaterial(wet)
    if (when === 'before') Object.assign(model, { entity: game.spawn('Thing'), game, shape: 'plane', copies }).onReady()

    expect(drawnWith(model).every((material) => material === wet)).toBe(true)
    model.shape = 'sphere'
    model.size = 3
    expect(drawnWith(model).every((material) => material === wet)).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it('leaves the material of the game alone: not its color, and it is not freed with the Model', async () => {
    const built = await emptyStage()
    const { game } = built
    const { material: wet, freed } = gameMaterial('wet')
    const colorless = new THREE.NodeMaterial()
    const model = modelWith(built, { shape: 'box', color: 0x112233 })
    const own = defined(drawnWith(model)[0])
    const ownFreed = vi.spyOn(own, 'dispose')

    model.setMaterial(wet)
    model.color = 0xff0000
    expect(wet.color.getHex()).toBe(0xffffff)
    model.setMaterial(colorless)
    expect(() => { model.color = 0x00ff00 }).not.toThrow()
    model.setMaterial(wet)
    model.entity.destroy()
    expect([ownFreed.mock.calls.length, freed()]).toEqual([1, 0])

    loadScene(game, scene3d([]), REGISTRY)
    const next = modelWith(built, { shape: 'box' })
    next.setMaterial(wet)
    expect(drawnWith(next)[0]).toBe(wet)
  })
})
