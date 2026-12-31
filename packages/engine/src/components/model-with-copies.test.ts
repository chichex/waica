// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { ModelCopy } from '../model-copies.js'
import { boxMesh, ShapedModels } from '../physics-3d/test-model-collider.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { meshesUnder, ready3dGame, registryOf, scene3d, use3dTestEnvironment, type Game3d } from '../test-game-3d.js'
import { beforeRender, copyMeshes, drawnAt, drawnMatrices, lookingFrom } from '../test-model-copies.js'
import { defined, match } from '../test-support.js'
import { Model } from './model.js'

use3dTestEnvironment()

const BARK = new THREE.MeshStandardMaterial({ name: 'bark' })
const LEAVES = new THREE.MeshStandardMaterial({ name: 'leaves' })

/** A trunk of two meshes and a crown: three meshes of two materials. */
function tree(): THREE.Object3D[] {
  const painted = (mesh: THREE.Mesh, material: THREE.Material): THREE.Mesh => Object.assign(mesh, { material })
  return [painted(boxMesh([1, 4, 1], [0, 2, 0]), BARK), painted(boxMesh([2, 0.5, 0.5], [1, 3, 0], 30), BARK), painted(boxMesh([3, 3, 3], [0, 5, 0]), LEAVES)]
}

/** A box, and another that a bone moves. */
function puppet(): THREE.Object3D[] {
  const body = new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 1, 1), BARK)
  const bone = new THREE.Bone()
  body.add(bone)
  body.bind(new THREE.Skeleton([bone]))
  return [boxMesh([1, 1, 1]), body]
}

async function gameWith(entities: SceneEntityJson[]): Promise<Game3d> {
  const models = new ShapedModels({ '/tree.glb': tree, '/puppet.glb': puppet })
  const built = await ready3dGame(undefined, undefined, { models })
  loadScene(built.game, scene3d(entities), registryOf({ Model }))
  return { ...built, models }
}

const modelIn = (props: Record<string, unknown>, name = 'Meadow'): SceneEntityJson => ({ name, components: [{ type: 'Model', props }] })

/** The Model of a scene of that one entity, once its file has arrived. */
async function modelOf(props: Record<string, unknown>): Promise<{ model: Model; built: Game3d }> {
  const built = await gameWith([modelIn(props)])
  await built.game.assets.ready()
  return { model: defined(defined(built.game.find('Meadow')).get(Model)), built }
}

const EVERYWHERE = (): THREE.Camera => lookingFrom([0, 0, 500], [0, 0, 0], new THREE.OrthographicCamera(-5000, 5000, 5000, -5000, 0.1, 1000))

/** The x of the copies the camera draws from far away, where it sees them all. */
function copiesOf(model: Model): number[] {
  const { seen } = copyMeshes(model.root)
  for (const mesh of seen) beforeRender(mesh, EVERYWHERE())
  return seen[0] ? drawnAt(seen[0]) : []
}

const row = (count: number): ModelCopy[] => Array.from({ length: count }, (_, x) => ({ position: [x, 0, 0] }))

const drawsInstances = (mesh: THREE.Mesh): mesh is THREE.InstancedMesh => mesh instanceof THREE.InstancedMesh

/** Every corner a mesh draws, in the world, at each of its instances. */
function corners(mesh: THREE.Mesh): number[] {
  const at = mesh.geometry.getAttribute('position')
  const places = drawsInstances(mesh) ? drawnMatrices(mesh) : [new THREE.Matrix4()]
  return places.flatMap((place) => {
    const world = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, place)
    return Array.from({ length: at.count }, (_, index) => new THREE.Vector3().fromBufferAttribute(at, index).applyMatrix4(world).toArray()).flat()
  })
}

describe('Model.copies, where each one is drawn (issue #482)', () => {
  const places: Required<ModelCopy>[] = [
    // The nearest to the camera first, as they are drawn.
    { position: [-4, 0, 6], rotation: [0, 270, 0], scale: [1.5, 1.5, 1.5] },
    { position: [3, 1, -2], rotation: [20, 130, -45], scale: [1, 2, 0.5] },
  ]
  const grove: SceneEntityJson = { name: 'Grove', position: [5, 2, -3], rotation: [10, 40, 5], scale: [2, 2, 2] }

  it.each([['a file', { src: '/tree.glb' }], ['a basic shape', { shape: 'sphere', size: 3 }]])('is exactly where a Model of its own would be, under a moved, turned and scaled entity: %s', async (_, props) => {
    const single = places.map((place, index) => ({ ...modelIn(props, `Single ${index}`), parent: 'Grove', ...place }) as SceneEntityJson)
    const { game } = await gameWith([grove, { ...modelIn({ ...props, copies: places }, 'Copies'), parent: 'Grove' }, ...single])
    await game.assets.ready()
    game.scene.updateMatrixWorld(true)
    const rootOf = (name: string): THREE.Object3D => defined(defined(defined(game.find(name)).get(Model)).root)

    const { seen } = copyMeshes(rootOf('Copies'))
    for (const mesh of seen) beforeRender(mesh, EVERYWHERE())

    const materials = new Set(places.flatMap((__, index) => meshesUnder(rootOf(`Single ${index}`)).map(({ material }) => (material as THREE.Material).name)))
    expect(seen.map(({ material }) => (material as THREE.Material).name)).toEqual([...materials])
    for (const mesh of seen) {
      const alone = places.flatMap((__, index) => meshesUnder(rootOf(`Single ${index}`)).filter(({ material }) => (material as THREE.Material).name === (mesh.material as THREE.Material).name).flatMap(corners))
      const drawn = corners(mesh)
      expect(drawn).toHaveLength(alone.length)
      expect(Math.max(...drawn.map((value, at) => Math.abs(value - defined(alone[at]))))).toBeLessThan(1e-4)
    }
  })
})

describe('Model.copies, set from code (issue #482)', () => {
  it('adds, moves and removes copies, from one to a hundred and back', async () => {
    const { model } = await modelOf({ src: '/tree.glb', copies: '7 0 0 0 0 0 1 1 1' })
    expect(copiesOf(model)).toEqual([7])

    model.copies = row(100)
    expect(copiesOf(model)).toEqual(row(100).map(({ position: [x] }) => x))
    expect(model.copyCount).toEqual({ total: 100, drawn: 100 })
    model.copies = [{ position: [4, 0, 0] }, { position: [-4, 0, 0] }]
    expect(copiesOf(model)).toEqual([4, -4])
    expect(copyMeshes(model.root).seen).toHaveLength(2)
  })

  it('draws a whole meadow on a Model that had none, and goes back to the one model', async () => {
    const { model } = await modelOf({ shape: 'box' })
    const [alone] = meshesUnder(defined(model.root))
    expect(alone).not.toBeInstanceOf(THREE.InstancedMesh)
    expect([model.copies, model.copyCount]).toEqual(['', null])

    model.copies = row(3000)
    expect(copiesOf(model)).toHaveLength(3000)
    model.copies = []
    expect(copiesOf(model)).toEqual([])
    expect(meshesUnder(defined(model.root)).every(drawsInstances)).toBe(true)
    expect([model.copies, model.copyCount]).toEqual([[], { total: 0, drawn: 0 }])

    model.copies = ''
    const again = meshesUnder(defined(model.root))
    expect(again).toHaveLength(1)
    expect(again[0]).not.toBeInstanceOf(THREE.InstancedMesh)
    expect([model.copies, model.copyCount]).toEqual(['', null])
  })
})

describe('Model.copies, before there is anything to draw (issue #482)', () => {
  it('draws nothing for an empty list, and then what comes after it', async () => {
    const { model } = await modelOf({ src: '/tree.glb', copies: [] })
    expect(meshesUnder(defined(model.root))).toEqual([])

    model.copies = row(2)
    expect(copiesOf(model)).toEqual([0, 1])
  })

  it('takes the last list when the file arrives after it', async () => {
    const { game, models } = await gameWith([])
    models.hold('/tree.glb')
    const model = game.spawn('Late').add(Model, { src: '/tree.glb', copies: row(1) })
    model.copies = row(3)
    expect(meshesUnder(defined(model.root))).toEqual([])
    expect(model.copyCount).toEqual({ total: 3, drawn: 0 })

    models.release('/tree.glb')
    await game.assets.ready()

    expect(copiesOf(model)).toEqual([0, 1, 2])
  })
})

describe('Model.copies that cannot be drawn (issue #482)', () => {
  it.each([
    ['null', null], ['a number', 5], ['an object', {}], ['a list with null', [null]], ['a list with no position', [{}]],
    ['a text with a bad copy', '1 0 0 0 0 0 1 1 1;2 0 0'], ['a mirrored copy', [{ position: [0, 0, 0], scale: [-1, 1, 1] }]],
  ])('warns once, draws none and lets the scene load: %s', async (_, copies) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { model, built } = await modelOf({ src: '/tree.glb', copies })

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(match.stringContaining('"Meadow": no copy of its Model is drawn: '))
    expect(built.game.find('Meadow')?.alive).toBe(true)
    expect(meshesUnder(defined(model.root))).toEqual([])
    expect(model.copies).toEqual([])
  })

  it('takes away the copies there were, not only the bad one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { model } = await modelOf({ shape: 'box', copies: row(5) })

    model.copies = [...row(2), { position: [Number.NaN, 0, 0] }]

    expect(copiesOf(model)).toEqual([])
    expect(warn).toHaveBeenCalledWith('[waica] "Meadow": no copy of its Model is drawn: copy 3 of 3 has NaN where a finite number goes')
  })

  it('warns that a file with a skeleton has none, and draws it as a Model without them', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { model } = await modelOf({ src: '/puppet.glb', copies: row(2) })
    expect(warn.mock.calls).toEqual([['[waica] "Meadow": no copy of its Model is drawn: "/puppet.glb" has a skeleton, and copies are not animated']])
    expect(meshesUnder(defined(model.root))).toEqual([])

    model.copies = ''
    await model.handle?.settled
    expect(meshesUnder(defined(model.root))).toHaveLength(2)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('Model.copies wrong at every step (issue #482)', () => {
  it('warns once of the same problem, and again after a list that was right', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { model } = await modelOf({ shape: 'box', copies: row(2) })
    const wrong: ModelCopy[] = [{ position: [Number.NaN, 0, 0] }]

    for (let step = 0; step < 3; step += 1) model.copies = wrong
    expect(warn).toHaveBeenCalledTimes(1)

    model.copies = row(2)
    model.copies = wrong
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

describe('Model.copies of a basic shape (issue #482)', () => {
  it.each([['box', 24], ['sphere', 33 * 17], ['plane', 4]])('draws a %s in one mesh, and follows its color live', async (shape, vertices) => {
    const { model } = await modelOf({ shape, color: 0x112233, copies: row(4) })
    const { seen, casting } = copyMeshes(model.root)
    const colorOf = (mesh: THREE.Mesh | undefined): number => (defined(mesh).material as THREE.MeshStandardNodeMaterial).color.getHex()
    expect([seen.length, casting.length, seen[0]?.geometry.getAttribute('position').count]).toEqual([1, 1, vertices])

    model.color = 0xff0000

    expect([colorOf(seen[0]), colorOf(casting[0])]).toEqual([0xff0000, 0xff0000])
    expect(copyMeshes(model.root)).toEqual({ seen, casting })
  })

  it('takes another shape and another size live, in what it draws, in the box around it and in what the camera leaves out', async () => {
    const { model } = await modelOf({ shape: 'box', copies: [{ position: [0, 0, 0] }, { position: [10, 0, 0] }] })
    const around = (): number[] => {
      const { min, max } = new THREE.Box3().setFromObject(defined(model.root))
      return [...min.toArray(), ...max.toArray()].map((value) => Math.round(value * 1000) / 1000 + 0)
    }
    /** Which copies a camera 10 in front of the first one sees. */
    const inView = (): number[] => {
      const mesh = defined(copyMeshes(model.root).seen[0])
      beforeRender(mesh, lookingFrom([0, 0, 10], [0, 0, 0]))
      return drawnAt(mesh)
    }
    expect([around(), inView()]).toEqual([[-0.5, -0.5, -0.5, 10.5, 0.5, 0.5], [0]])

    model.size = 8
    expect([around(), inView()]).toEqual([[-4, -4, -4, 14, 4, 4], [0, 10]])
    model.shape = 'plane'
    expect(around()).toEqual([-4, 0, -4, 14, 0, 4])
  })
})

describe('Model.copies and what is theirs (issue #482)', () => {
  it('cast and receive shadows as the Model says, live, whatever the camera draws', async () => {
    const { model } = await modelOf({ src: '/tree.glb', copies: row(2), castShadows: false })
    const flags = (): unknown[] => {
      const { seen, casting } = copyMeshes(model.root)
      return [seen, casting].map((meshes) => meshes.map(({ visible, receiveShadow }) => [visible, receiveShadow]))
    }
    expect(flags()).toEqual([[[true, true], [true, true]], [[false, true], [false, true]]])

    model.castShadows = true
    model.receiveShadows = false
    expect(flags()).toEqual([[[true, false], [true, false]], [[true, false], [true, false]]])
    model.copies = row(50)
    expect(flags()).toEqual([[[true, false], [true, false]], [[true, false], [true, false]]])
  })

  it('leaves the file as it was: only what was made for the copies is freed with them', async () => {
    const { model, built } = await modelOf({ src: '/tree.glb', copies: row(2) })
    const freed: string[] = []
    const watch = (mesh: THREE.Mesh, owner: string): void => {
      mesh.geometry.addEventListener('dispose', () => freed.push(`${owner} geometry`))
      ;(mesh.material as THREE.Material).addEventListener('dispose', () => freed.push(`${owner} material`))
    }
    for (const mesh of meshesUnder(defined(built.models.scenes.get('/tree.glb')))) watch(mesh, 'file')
    const { seen, casting } = copyMeshes(model.root)
    for (const mesh of seen) mesh.geometry.addEventListener('dispose', () => freed.push('copies geometry'))
    for (const mesh of [...seen, ...casting]) mesh.addEventListener('dispose', () => freed.push('instances'))
    const root = defined(model.root)

    defined(built.game.find('Meadow')).destroy()

    expect(freed.sort()).toEqual(['copies geometry', 'copies geometry', 'instances', 'instances', 'instances', 'instances'])
    expect(root.children).toEqual([])
    expect(root.parent).toBeNull()
  })

  it('has no handle to animate: its Animator would move a model that nobody sees', async () => {
    const { model } = await modelOf({ src: '/tree.glb', copies: row(2) })
    expect(model.handle).toBeNull()
  })
})
