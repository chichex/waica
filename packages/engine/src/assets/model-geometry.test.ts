// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { boxFile, boxMesh, ShapedModels } from '../physics-3d/test-model-collider.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { animatedRig, bonesOf, RIG_URL, step } from '../test-rig.js'
import { defined } from '../test-support.js'
import { AssetLoader } from './asset-loader.js'
import type { ModelGeometry } from './model-geometry.js'

// Issue #466: a glb's triangles where it is drawn, for what needs its shape.

use3dTestEnvironment()
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const EMPTY = { triangles: 0, vertices: 0, bounds: true }

/** The geometry of a file that holds `meshes`, once loaded. */
async function geometryOf(...meshes: THREE.Object3D[]): Promise<ModelGeometry> {
  const models = new ShapedModels({ '/model.glb': () => meshes })
  const loader = new AssetLoader({ models })
  await loader.preload(['/model.glb'])
  return defined(loader.modelGeometry('/model.glb'))
}

const sizesOf = ({ indices, vertices, bounds }: ModelGeometry) => ({ triangles: indices.length / 3, vertices: vertices.length / 3, bounds: bounds.isEmpty() })

const boundsOf = ({ bounds }: ModelGeometry): number[] => [...bounds.min.toArray(), ...bounds.max.toArray()].map((value) => Math.round(value * 1e4) / 1e4 + 0)

/** The volume the triangles enclose: positive only when every face looks outward. */
function enclosed({ vertices, indices }: ModelGeometry): number {
  const corner = (at: number): THREE.Vector3 => new THREE.Vector3().fromArray(vertices, defined(indices[at]) * 3)
  let volume = 0
  for (let at = 0; at < indices.length; at += 3) volume += corner(at).dot(corner(at + 1).cross(corner(at + 2))) / 6
  return volume
}

describe('the triangles of a file', () => {
  it('are where its nodes put them: moved, turned, scaled and nested', async () => {
    const turned = boxMesh([2, 1, 1], [0, 0, 0], 90)
    const group = new THREE.Group()
    group.position.set(10, 0, 0)
    group.scale.setScalar(2)
    group.add(turned)

    const geometry = await geometryOf(group, boxMesh([1, 1, 1], [0, 5, 0]))

    expect(sizesOf(geometry)).toEqual({ triangles: 24, vertices: 48, bounds: false })
    expect(boundsOf(geometry)).toEqual([-0.5, -2, -1, 11, 5.5, 1])
    expect(enclosed(geometry)).toBeCloseTo(2 * 8 + 1, 4)
  })

  it('keep their front out under a mirrored node, as three draws them', async () => {
    const mirrored = boxMesh([1, 2, 3])
    mirrored.scale.x = -1

    expect(enclosed(await geometryOf(mirrored))).toBeCloseTo(6, 4)
  })

  it('are read from a mesh without an index too, and never from lines', async () => {
    const lines = new THREE.LineSegments(new THREE.BoxGeometry(9, 9, 9), new THREE.LineBasicMaterial())
    const loose = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), new THREE.MeshStandardMaterial())

    const [read, none] = [await geometryOf(lines, loose), await geometryOf(lines)]
    expect(sizesOf(read)).toEqual({ triangles: 12, vertices: 36, bounds: false })
    expect(sizesOf(none)).toEqual(EMPTY)
    expect([read.problem, none.problem]).toEqual([null, 'has no triangles'])
  })

  it('leave out what is drawn as GPU instances, which is not drawn where its node is', async () => {
    const instances = new THREE.InstancedMesh(new THREE.BoxGeometry(9, 9, 9), new THREE.MeshStandardMaterial(), 1)
    instances.setMatrixAt(0, new THREE.Matrix4().makeTranslation(50, 0, 0))

    expect(boundsOf(await geometryOf(instances, boxMesh([1, 1, 1])))).toEqual([-0.5, -0.5, -0.5, 0.5, 0.5, 0.5])
    expect(sizesOf(await geometryOf(instances))).toEqual(EMPTY)
  })
})

describe('when a file has triangles', () => {
  it('not before it settles nor for one nobody asked for, then once and for all', async () => {
    const url = boxFile([1, 1, 1])
    const models = new ShapedModels()
    models.hold(url)
    const loader = new AssetLoader({ models })
    expect(loader.modelGeometry(url)).toBeNull()
    const loading = loader.preload([url])
    expect(loader.modelGeometry(url)).toBeNull()

    models.release(url)
    await loading

    const geometry = loader.modelGeometry(url)
    expect(sizesOf(defined(geometry))).toEqual({ triangles: 12, vertices: 24, bounds: false })
    expect(loader.modelGeometry(url)).toBe(geometry)
    expect(models.loadCalls).toEqual([url])
  })

  it('has none when it failed to load', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const models = new ShapedModels()
    models.failUrl('/missing.glb')
    const loader = new AssetLoader({ models })

    await loader.preload(['/missing.glb'])

    const geometry = defined(loader.modelGeometry('/missing.glb'))
    expect(sizesOf(geometry)).toEqual(EMPTY)
    expect(geometry.problem).toBe('failed to load')
  })
})

describe('a damaged file has none, and says why', () => {
  it('with a triangle that names a vertex it lacks, whatever its other meshes hold', async () => {
    const broken = boxMesh([1, 1, 1])
    broken.name = 'Crate'
    defined(broken.geometry.index).setX(4, 24)

    const geometry = await geometryOf(broken, boxMesh([1, 1, 1]))
    expect(sizesOf(geometry)).toEqual(EMPTY)
    expect(geometry.problem).toBe('is damaged: a triangle of "Crate" names vertex 24 of 24')
  })

  it('with a negative index, which a file of signed indices may hold', async () => {
    const broken = boxMesh([1, 1, 1])
    broken.geometry.setIndex(new THREE.BufferAttribute(new Int16Array([0, 1, 2, 2, 1, -1]), 1))

    expect(sizesOf(await geometryOf(broken))).toEqual(EMPTY)
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('with a vertex at %s', async (value) => {
    const broken = boxMesh([1, 1, 1])
    broken.geometry.getAttribute('position').setY(3, value)

    const geometry = await geometryOf(broken)
    expect(sizesOf(geometry)).toEqual(EMPTY)
    expect(geometry.problem).toBe('is damaged: a vertex is not three finite numbers')
  })
})

describe('a skinned file', () => {
  it('has the pose it was built in, whatever an Animator has done to its clones', async () => {
    const { game, entity } = await animatedRig({ initialClip: 'jump' })
    const [root] = bonesOf(entity)
    step(game, 10)
    defined(root).position.y += 50
    entity.node.updateMatrixWorld(true)

    const geometry = defined(game.assets.modelGeometry(RIG_URL))

    const built = await animatedRig()
    expect(boundsOf(geometry)).toEqual(boundsOf(defined(built.game.assets.modelGeometry(RIG_URL))))
    expect(geometry.bounds.max.y).toBeLessThan(10)
    expect(geometry.bounds.isEmpty()).toBe(false)
  })
})
