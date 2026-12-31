// @vitest-environment happy-dom
import { positionLocal } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { frustumOf } from '../in-view.js'
import { swayOf, SWAYED_POSITION } from '../model-wind.js'
import { boxFile, boxMesh, ShapedModels } from '../physics-3d/test-model-collider.js'
import { loadScene, type SceneComponentJson, type SceneEntityJson, type SceneJson } from '../scene.js'
import { meshesUnder, ready3dGame, registryOf, scene3d, use3dTestEnvironment, type Game3d } from '../test-game-3d.js'
import { beforeRender, copyMeshes, drawnAt, lookingFrom } from '../test-model-copies.js'
import { renderFrame, stepFrame, type AnyMesh } from '../test-sprite-batches.js'
import { defined } from '../test-support.js'
import { Collider } from './collider.js'
import { Model } from './model.js'

// Issue #490, ADR 0083: the wind sways a Model, from its base, which stays still, to its top.

use3dTestEnvironment()

const painted = (mesh: THREE.Mesh, name: string): THREE.Mesh => Object.assign(mesh, { material: new THREE.MeshStandardMaterial({ name }) })

/** A trunk 4 high, and a crown over it that its node lays down: 7 high in all. */
function tree(): THREE.Object3D[] {
  const crown = painted(boxMesh([2, 1, 3], [0, 5.5, 0]), 'leaves')
  crown.rotation.x = -Math.PI / 2
  return [painted(boxMesh([1, 4, 1], [0, 2, 0]), 'bark'), crown]
}

/** The same tree for far away, half as high and all of one material. */
const bush = (): THREE.Object3D[] => [painted(boxMesh([2, 3.5, 2], [0, 1.75, 0]), 'leaves')]

/** A box whose file has tangents. */
function carved(): THREE.Object3D[] {
  const mesh = painted(boxMesh([1, 1, 1]), 'stone')
  mesh.geometry.setAttribute('tangent', new THREE.BufferAttribute(new Float32Array(96), 4))
  return [mesh]
}

/** Tufts of grass that the file repeats as GPU instances. */
const tufts = (): THREE.Object3D[] => [painted(new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.5, 0.1), undefined, 3), 'grass')]
/** The same, on the ground of the same file. */
const meadow = (): THREE.Object3D[] => [painted(boxMesh([10, 0.1, 10]), 'soil'), ...tufts()]

/** A box with a triangle that names a vertex it lacks. */
function damaged(): THREE.Object3D[] {
  const mesh = painted(boxMesh([1, 2, 1]), 'stone')
  mesh.geometry.setIndex([0, 1, 99])
  return [mesh]
}

/** A figure 4 high that its file keeps in centimetres and lying down: its skeleton is what stands it up. */
function puppet(): THREE.Object3D[] {
  const geometry = new THREE.BoxGeometry(100, 100, 400).translate(0, 0, 200)
  const { count } = geometry.getAttribute('position')
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(count * 4), 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(count * 4).fill(0.25), 4))
  const armature = new THREE.Group()
  armature.rotation.x = -Math.PI / 2
  armature.scale.setScalar(0.01)
  const bone = new THREE.Bone()
  armature.add(bone)
  const body = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({ name: 'cloth' }))
  body.bind(new THREE.Skeleton([bone], [new THREE.Matrix4()]), new THREE.Matrix4())
  return [armature, body]
}

const TREE = { src: '/tree.glb' }
const LIGHTER = { lighter: [{ src: '/bush.glb', from: 30 }] }
const COPIES = '0 0 0 0 0 0 1 1 1;8 0 3 0 90 0 2 2 2'

const sceneOf = (props: Record<string, unknown>, entity: Partial<SceneEntityJson> = {}, beside: SceneComponentJson[] = []): SceneJson =>
  scene3d([{ name: 'Tree', ...entity, components: [{ type: 'Model', props }, ...beside] }])

const REGISTRY = registryOf({ Model, Collider })

interface Stage extends Game3d {
  model: Model
}

const modelIn = ({ game }: Game3d): Model => defined(defined(game.find('Tree')).get(Model))

/** A scene with that one Model, once its files have arrived. */
async function stage(...scene: Parameters<typeof sceneOf>): Promise<Stage> {
  const models = new ShapedModels({
    '/tree.glb': tree, '/bush.glb': bush, '/carved.glb': carved, '/tufts.glb': tufts, '/meadow.glb': meadow, '/damaged.glb': damaged, '/puppet.glb': puppet,
  })
  const built = { ...(await ready3dGame(undefined, undefined, { models })), models }
  loadScene(built.game, sceneOf(...scene), REGISTRY)
  await built.game.assets.ready()
  return { ...built, model: modelIn(built) }
}

const meshesOf = (model: Model): AnyMesh[] => meshesUnder(defined(model.root))
const materialsOf = (model: Model): THREE.Material[] => meshesOf(model).flatMap(({ material }) => material)
const sways = (material: THREE.Material): boolean => Reflect.get(material, 'positionNode') === SWAYED_POSITION
/** The materials that the wind moves, by name, one for each mesh. */
const swaying = (model: Model): string[] => materialsOf(model).filter(sways).map(({ name }) => name)

const warnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {})

describe('the materials the wind moves (issue #490)', () => {
  it('are all of the file, or only the ones the scene names, and none without a wind', async () => {
    const { model, models } = await stage(TREE)
    const own = meshesUnder(defined(models.scenes.get('/tree.glb'))).map(({ material }) => material)
    expect(materialsOf(model)).toEqual(own)
    expect(swaying(model)).toEqual([])

    model.wind = 0.3
    expect(swaying(model)).toEqual(['bark', 'leaves'])
    model.windMaterials = ['leaves']
    expect(swaying(model)).toEqual(['leaves'])
    expect(materialsOf(model)[0]).toBe(own[0])

    model.wind = 0
    expect(materialsOf(model).every((material, at) => material === own[at])).toBe(true)
    expect(meshesOf(model).map(swayOf)).toEqual([null, null])
  })

  it('are looked for in the file of each version, with one warning for each name it has not', async () => {
    const warn = warnings()
    const { model } = await stage({ ...TREE, ...LIGHTER, wind: 0.3, windMaterials: ['bark', 'moss'] })
    expect(swaying(model)).toEqual(['bark'])
    model.windMaterials = ['moss', 'leaves']
    model.castShadows = false

    expect(swaying(model)).toEqual(['leaves', 'leaves'])
    expect(warn.mock.calls.flat().sort()).toEqual([
      '[waica] "Tree": "/bush.glb" has no material named "bark" for the wind of its Model to move',
      '[waica] "Tree": "/bush.glb" has no material named "moss" for the wind of its Model to move',
      '[waica] "Tree": "/tree.glb" has no material named "moss" for the wind of its Model to move',
    ])
  })

  it('are the same in what the camera draws of its copies and in what casts their shadow, however many there come to be', async () => {
    const { model } = await stage({ ...TREE, copies: COPIES, wind: 0.3, windMaterials: ['leaves'] })
    for (const copies of [COPIES, Array.from({ length: 40 }, (_, x) => ({ position: [x, 0, 0] as const }))]) {
      model.copies = copies
      const { seen, casting } = copyMeshes(model.root)
      expect(seen.map(({ material }) => sways(material as THREE.Material))).toEqual([false, true])
      expect(casting.map(({ material }) => material)).toEqual(seen.map(({ material }) => material))
      expect(casting.map((mesh) => swayOf(mesh)?.wind.wind)).toEqual([undefined, 0.3])
    }
  })
})

describe('a material that the game changed by hand (issue #490)', () => {
  it('stays on a Model that asks for nothing, whatever arrives or changes', async () => {
    const { model, models, game } = await stage(TREE)
    const own = new THREE.MeshStandardMaterial()
    for (const mesh of meshesOf(model)) mesh.material = own
    model.castShadows = false
    model.windSpeed = 2
    expect(materialsOf(model)).toEqual([own, own])

    models.hold('/bush.glb')
    model.lighter = LIGHTER.lighter
    await model.handle?.settled
    for (const mesh of meshesOf(model)) mesh.material = own
    models.release('/bush.glb')
    await game.assets.ready()
    expect(materialsOf(model).slice(0, 2)).toEqual([own, own])
  })

  it('is the one that comes back when the wind stops', async () => {
    const { model } = await stage({ ...TREE, wind: 0.3 })
    const own = new THREE.MeshStandardMaterial({ name: 'mine' })
    defined(meshesOf(model)[0]).material = own
    model.wind = 0
    expect(materialsOf(model).map(({ name }) => name)).toEqual(['mine', 'leaves'])
    expect(materialsOf(model)[0]).toBe(own)
  })

  it('keeps the position that the game gave it on a basic shape, with a wind and without one', async () => {
    const { model } = await stage({ shape: 'plane' })
    const material = defined(materialsOf(model)[0]) as THREE.MeshStandardNodeMaterial
    const waves = positionLocal.add(0.1)
    material.positionNode = waves
    const { version } = material

    model.size = 3
    model.castShadows = false
    for (const wind of [0.3, 0]) {
      model.wind = wind
      expect([material.positionNode === waves, material.version]).toEqual([true, version])
    }
  })
})

/** How high the wind takes each vertex of the meshes to be in the Model, from the lowest: where its skeleton has it, and for a copy, before it has a place. */
function heights(meshes: readonly AnyMesh[]): number[] {
  return meshes.flatMap((mesh) => {
    const { rise } = defined(swayOf(mesh))
    return Array.from({ length: mesh.geometry.getAttribute('position').count }, (_, index) => {
      const { x, y, z } = mesh.getVertexPosition(index, new THREE.Vector3())
      return Math.round(rise.dot(new THREE.Vector4(x, y, z, 1)) * 1e5) / 1e5 + 0
    })
  }).sort((one, other) => one - other)
}

describe('how much the wind moves each part (issue #490)', () => {
  it('goes by its height in the whole Model, the same with copies and without them', async () => {
    const [{ model: alone }, { model: many }] = [await stage({ ...TREE, wind: 0.3 }, { position: [3, 9, 1], scale: [2, 5, 2] }), await stage({ ...TREE, wind: 0.3, copies: COPIES })]
    const own = heights(meshesOf(alone))
    expect([...new Set(own)]).toEqual([0, 0.57143, 1])
    expect(heights(copyMeshes(many.root).seen)).toEqual(own)
  })

  it('is the one of its own file for a lighter version, however high that one is', async () => {
    for (const copies of ['', COPIES]) {
      const { model } = await stage({ ...TREE, ...LIGHTER, copies, wind: 0.3 })
      const meshes = copies === '' ? meshesOf(model) : copyMeshes(model.root).seen
      expect([...new Set(heights(meshes.slice(-1)))]).toEqual([0, 0.5])
    }
  })

  it.each([
    ['only what its file repeats as GPU instances', '/tufts.glb'], ['that and the ground under it', '/meadow.glb'],
    ['a damaged file, which has no measure', '/damaged.glb'], ['a skeleton that stands it up at another scale', '/puppet.glb'],
  ])('goes from its base to its top too in a Model of %s', async (_, src) => {
    const { game, model } = await stage({ src, wind: 0.3 }, { position: [3, 9, 1], scale: [2, 5, 2] })
    game.scene.updateMatrixWorld(true)
    expect([...new Set(heights(meshesOf(model).slice(-1)))]).toEqual([0, 1])
  })
})

describe('a basic shape in the wind (issue #490)', () => {
  it.each([['alone', ''], ['with copies', COPIES]])('sways as the scene says, stops, and follows its color live: %s', async (_, copies) => {
    const { model } = await stage({ shape: 'box', size: 4, copies, wind: 0.3, windMaterials: ['leaves'] })
    const [material] = materialsOf(model) as THREE.MeshStandardNodeMaterial[]
    const before = defined(material).version
    expect(materialsOf(model).every((each) => each === material && sways(each))).toBe(true)
    expect([...new Set(heights(meshesOf(model).slice(0, 1)))]).toEqual([0, 1])

    model.color = 0xff0000
    model.wind = 0
    expect([defined(material).color.getHex(), defined(material).positionNode]).toEqual([0xff0000, null])
    // Or three would go on drawing it with the shader it has.
    expect(defined(material).version).toBeGreaterThan(before)
    expect(materialsOf(model)[0]).toBe(material)

    model.wind = 0.3
    model.shape = 'plane'
    expect(materialsOf(model).every(sways)).toBe(true)
    // It lies on the ground: it has no top.
    expect([...new Set(heights(meshesOf(model).slice(0, 1)))]).toEqual([0])
  })
})

/** A camera that sees from -5 to 5 of the x axis. */
const WINDOW = (): THREE.Camera => lookingFrom([0, 0, 20], [0, 0, 0], new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 60))

describe('what the wind takes into view (issue #490)', () => {
  // A box of side 0.1, 0.3 out of the view.
  const small = { position: [5.35, 0, 0], scale: [0.1, 0.1, 0.1] } satisfies Partial<SceneEntityJson>

  it.each([['with no wind', 0, false], ['with one that does not get there', 0.1, false], ['with one that does', 0.5, true]])('is drawn, whatever the scale of the entity: %s', async (_, wind, isSeen) => {
    const { game, model } = await stage({ src: boxFile([1, 1, 1]), wind }, small)
    renderFrame(game)
    const mesh = defined(meshesOf(model)[0])
    mesh.updateWorldMatrix(true, false)
    expect(mesh.intersectsFrustum(frustumOf(WINDOW()))).toBe(isSeen)
    // Other Models share it, and a click looks at it.
    expect(mesh.geometry.boundingSphere?.radius).toBeCloseTo(Math.sqrt(0.75), 5)

    model.copies = '0 0 0 0 0 0 1 1 1'
    await game.assets.ready()
    const seen = defined(copyMeshes(model.root).seen[0])
    beforeRender(seen, WINDOW())
    expect(drawnAt(seen)).toHaveLength(isSeen ? 1 : 0)
  })

  it('is culled as before once the wind stops', async () => {
    const { game, model } = await stage({ src: boxFile([1, 1, 1]), wind: 0.5 }, small)
    renderFrame(game)
    model.wind = 0
    renderFrame(game)
    const mesh = defined(meshesOf(model)[0])
    expect('boundingSphere' in mesh).toBe(false)
    expect(mesh.intersectsFrustum(frustumOf(WINDOW()))).toBe(false)
  })

  it('takes no click and no Collider with it', async () => {
    const hits = async (wind: number): Promise<unknown[]> => {
      const { game, model } = await stage({ src: boxFile([2, 2, 2]), wind }, {}, [{ type: 'Collider', props: { shape: 'mesh' } }])
      for (let step = 0; step < 20; step += 1) stepFrame(game)
      return [0, 0.95, 1.05, 1.5].map((x) => [
        new THREE.Raycaster(new THREE.Vector3(x, 0.9, 5), new THREE.Vector3(0, 0, -1)).intersectObject(defined(model.root)).length > 0,
        game.query.ray({ x, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 20)?.entity.name,
      ])
    }
    expect(await hits(0.8)).toEqual(await hits(0))
    expect(await hits(0.8)).toEqual([[true, 'Tree'], [true, 'Tree'], [false, undefined], [false, undefined]])
  })
})

describe('the wind over several scenes (issue #490)', () => {
  it.each([['a Model', TREE], ['its copies', { ...TREE, copies: COPIES }], ['the copies of a file with tangents', { src: '/carved.glb', copies: COPIES }]])('draws %s with the same materials each time, and they are freed with the file', async (_, props) => {
    const built = await stage({ ...props, wind: 0.3 })
    const { game } = built
    const first = new Set(materialsOf(built.model))
    const freed: THREE.Material[] = []
    for (const material of first) material.addEventListener('dispose', () => freed.push(material))

    for (let restart = 0; restart < 3; restart += 1) {
      loadScene(game, scene3d([]), REGISTRY)
      loadScene(game, sceneOf({ ...props, wind: 0.3 }), REGISTRY)
      await game.assets.ready()
      expect(new Set(materialsOf(modelIn(built)))).toEqual(first)
      expect(materialsOf(modelIn(built)).every((material) => first.has(material))).toBe(true)
    }
    expect(freed).toEqual([])

    game.dispose()
    expect(new Set(freed)).toEqual(first)
    expect(freed).toHaveLength(first.size)
  })
})

describe('the time of the wind (issue #490)', () => {
  const turnOf = (model: Model): number => defined(swayOf(defined(meshesOf(model)[0]))).wind.turn
  const run = ({ game }: Stage, steps: number): void => {
    for (let step = 0; step < steps; step += 1) stepFrame(game)
  }

  it('is the game’s: it stops with it, and is the same in two runs', async () => {
    const [one, other] = [await stage({ ...TREE, wind: 0.3 }), await stage({ ...TREE, wind: 0.3 })]
    run(one, 30)
    expect(turnOf(one.model)).toBeCloseTo(Math.PI / 2, 12)

    one.game.simulate = false
    run(one, 10)
    renderFrame(one.game)
    expect(turnOf(one.model)).toBeCloseTo(Math.PI / 2, 12)
    run(other, 30)
    expect(turnOf(other.model)).toBe(turnOf(one.model))
  })

  it('goes as fast as the Model says, set live', async () => {
    const built = await stage({ ...TREE, wind: 0.3, windSpeed: 0 })
    run(built, 30)
    expect(turnOf(built.model)).toBe(0)
    built.model.windSpeed = 1
    expect(turnOf(built.model)).toBeCloseTo(Math.PI, 12)
  })
})

describe('a wind that cannot be read (issue #490)', () => {
  it.each([
    ['wind', ['0.3', Number.NaN, Infinity, -1], 0],
    ['windSpeed', ['fast', Number.NaN, Infinity, -1], 0.5],
    ['windMaterials', ['leaves', 5, [null], {}], []],
  ] as const)('warns once of the same mistake and has the default: %s', async (field, values, fallback) => {
    const warn = warnings()
    for (const [index, value] of values.entries()) {
      const { model } = await stage({ ...TREE, wind: 0.3, [field]: value })
      for (let step = 0; step < 3; step += 1) Object.assign(model, { [field]: value })

      expect(warn).toHaveBeenCalledTimes(index + 1)
      expect(warn.mock.lastCall?.[0]).toContain(`[waica] "Tree": a field of the wind of its Model counts as left out: ${field} must`)
      expect(model[field]).toEqual(fallback)
      expect(swaying(model)).toEqual(field === 'wind' ? [] : ['bark', 'leaves'])
    }
  })
})
