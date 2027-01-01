// @vitest-environment happy-dom
import { color } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { expect, it } from 'vitest'
import { createMatteView } from './model-matte.js'
import { SWAYED_POSITION } from './model-wind.js'
import { STILL_AFTER, StillCasters, type Census } from './still-casters.js'
import { defined } from './test-support.js'

interface Yard {
  readonly scene: THREE.Scene
  readonly parent: THREE.Group
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  /** Walks the scene as the next frame of the engine does. */
  frame(): Census
  /** How many walks it takes until one says that the box stands still; null if none of the next twice `STILL_AFTER` does. */
  walksToStill(): number | null
}

/** One casting box with a cutout texture, under a parent. */
function yard(mesh: THREE.Mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ alphaMap: new THREE.Texture(), alphaTest: 0.5 }))): Yard {
  const scene = new THREE.Scene()
  const parent = new THREE.Group()
  mesh.castShadow = true
  mesh.name = 'box'
  parent.add(mesh)
  scene.add(parent)
  const casters = new StillCasters()
  const frame = (): Census => {
    scene.updateMatrixWorld()
    casters.openFrame()
    const census = casters.census(scene)
    casters.closeFrame()
    return census
  }
  const walksToStill = (): number | null => {
    for (let walks = 1; walks <= 2 * STILL_AFTER; walks += 1) {
      if (frame().casters.find(({ object }) => object === mesh)?.still) return walks
    }
    return null
  }
  return { scene, parent, mesh: mesh as Yard['mesh'], frame, walksToStill }
}

/** The walk that first sees a change, and the `STILL_AFTER` that find nothing new. */
const SETTLES = STILL_AFTER + 1

const CHANGES: [string, (place: Yard) => void][] = [
  ['it moves', ({ mesh }) => { mesh.position.x = 1 }],
  ['its parent moves', ({ parent }) => { parent.rotation.y = 1 }],
  ['a vertex is edited in place', ({ mesh }) => { mesh.geometry.getAttribute('position').needsUpdate = true }],
  ['the index is edited in place', ({ mesh }) => { defined(mesh.geometry.index).needsUpdate = true }],
  ['its draw range changes', ({ mesh }) => { mesh.geometry.setDrawRange(0, 6) }],
  ['its groups change', ({ mesh }) => { mesh.geometry.addGroup(0, 3, 0) }],
  ['its geometry is another', ({ mesh }) => { mesh.geometry = new THREE.BoxGeometry() }],
  ['its material is another', ({ mesh }) => { mesh.material = new THREE.MeshStandardMaterial() }],
  ['its material is hidden', ({ mesh }) => { mesh.material.visible = false }],
  ['its displacement changes', ({ mesh }) => { mesh.material.displacementScale = 2 }],
  ['the side of its shadow changes', ({ mesh }) => { mesh.material.shadowSide = THREE.DoubleSide }],
  ['its cutout texture is drawn again', ({ mesh }) => { defined(mesh.material.alphaMap).needsUpdate = true }],
  ['its cutout texture slides', ({ mesh }) => { defined(mesh.material.alphaMap).offset.x = 0.5 }],
  ['its layers change', ({ mesh }) => { mesh.layers.enable(3) }],
]

it.each(CHANGES)('counts what stays as it was as still, and not again until it has after %s', (_name, change) => {
  const place = yard()
  expect(place.walksToStill()).toBe(SETTLES)

  change(place)

  expect(place.walksToStill()).toBe(SETTLES)
})

it('never counts as still what moves every few walks, as what the steps move on a fast screen', () => {
  const place = yard()
  place.walksToStill()
  const still: (boolean | undefined)[] = []

  for (let walk = 0; walk < 4 * STILL_AFTER; walk += 1) {
    if (walk % STILL_AFTER === 0) place.mesh.position.x += 1
    still.push(place.frame().casters[0]?.still)
  }

  expect(still).not.toContain(true)
})

it.each([
  ['its count', (mesh: THREE.InstancedMesh) => { mesh.count = 1 }],
  ['an instance matrix', (mesh: THREE.InstancedMesh) => {
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(1, 0, 0))
    mesh.instanceMatrix.needsUpdate = true
  }],
])('sees a game change %s of its own instances', (_name, change) => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 2)
  const place = yard(mesh)
  expect(place.walksToStill()).toBe(SETTLES)

  change(mesh)

  expect(place.walksToStill()).toBe(SETTLES)
})

it('leaves out the empty places of a list of materials, as three does, and sees one move to another', () => {
  const materials = [new THREE.MeshStandardMaterial(), undefined] as THREE.Material[]
  const place = yard(new THREE.Mesh(new THREE.BoxGeometry(), materials))
  expect(place.walksToStill()).toBe(SETTLES)

  materials.reverse()

  expect(place.walksToStill()).toBe(SETTLES)
})

it.each([
  ['is hidden', ({ mesh }: Yard) => { mesh.visible = false }],
  ['has a hidden parent', ({ parent }: Yard) => { parent.visible = false }],
  ['is removed', ({ mesh }: Yard) => { mesh.removeFromParent() }],
  ['casts no more', ({ mesh }: Yard) => { mesh.castShadow = false }],
])('leaves out what %s', (_name, change) => {
  const place = yard()
  place.frame()

  change(place)

  expect(place.frame().casters).toEqual([])
})

const box = (material: THREE.Material = new THREE.MeshStandardMaterial()): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(), material)

const morphing = (): THREE.Mesh => {
  const geometry = new THREE.BoxGeometry()
  geometry.morphAttributes.position = [geometry.getAttribute('position').clone()]
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial())
}

const computed = (): THREE.Mesh => {
  const mesh = box()
  mesh.geometry.setAttribute('position', new THREE.StorageBufferAttribute(new Float32Array(9), 3))
  return mesh
}

const marked = <M extends THREE.Material>(material: M): M => Object.assign(material, { userData: { waicaStillShadow: true } })

const computedInstances = (): THREE.Mesh => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 2)
  mesh.instanceMatrix = new THREE.StorageInstancedBufferAttribute(2, 16)
  return mesh
}

const NEVER: [string, () => THREE.Mesh][] = [
  ['with a skeleton', () => new THREE.SkinnedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())],
  ['with morph targets', morphing],
  ['that is a BatchedMesh', () => new THREE.BatchedMesh(2, 100, 100, new THREE.MeshStandardMaterial())],
  ['with an onBeforeShadow of its own', () => Object.assign(box(), { onBeforeShadow: () => {} })],
  ['with a geometry that the GPU writes', computed],
  ['with instance matrices that the GPU writes', computedInstances],
  ['that the wind moves, marked or not', () => box(marked(Object.assign(new THREE.MeshStandardNodeMaterial(), { positionNode: SWAYED_POSITION })))],
  ['with the matte view of a marked material in the wind', () => box(createMatteView(marked(new THREE.MeshStandardNodeMaterial()), true))],
  ['that the wind moves', () => box(Object.assign(new THREE.MeshStandardNodeMaterial(), { positionNode: SWAYED_POSITION }))],
  ['with a color node and a cutout', () => box(Object.assign(new THREE.MeshStandardNodeMaterial({ alphaTest: 0.5 }), { colorNode: color(0xff0000) }))],
  ['with a texture that a render draws', () => box(new THREE.MeshStandardMaterial({ map: new THREE.RenderTarget(4, 4).texture }))],
]

it.each(NEVER)('never counts a mesh %s as still', (_name, make) => {
  const place = yard(make())

  expect(place.walksToStill()).toBeNull()
})

it('counts a node material as still once the game marks it', () => {
  const material = Object.assign(new THREE.MeshStandardNodeMaterial(), { colorNode: color(0xff0000) })
  const place = yard(box(material))
  expect(place.walksToStill()).toBeNull()

  material.userData.waicaStillShadow = true

  expect(place.walksToStill()).toBe(SETTLES)
})

it('keeps a marked material with a texture that a render draws as moving', () => {
  const place = yard(box(marked(new THREE.MeshStandardNodeMaterial({ map: new THREE.RenderTarget(4, 4).texture }))))

  expect(place.walksToStill()).toBeNull()
})

it('keeps the mark of a material in its matte view, set before or after the view was made', () => {
  const source = Object.assign(new THREE.MeshStandardNodeMaterial(), { colorNode: color(0xff0000) })
  const place = yard(box(createMatteView(source, false)))
  expect(place.walksToStill()).toBeNull()

  source.userData.waicaStillShadow = true

  expect(place.walksToStill()).toBe(SETTLES)
})

it.each([
  ['a render bundle', () => new THREE.BundleGroup()],
  ['a level of detail that chooses itself', () => new THREE.LOD()],
])('says that it cannot follow %s', (_name, make) => {
  const place = yard()
  expect(place.frame().whole).toBe(false)

  place.scene.add(make())

  expect(place.frame().whole).toBe(true)
})

it('has no frame between two frames, and walks once for each', () => {
  const casters = new StillCasters()
  const scene = new THREE.Scene()
  expect(casters.current).toBeNull()
  casters.openFrame()
  const first = casters.census(scene)
  expect(casters.census(scene)).toBe(first)
  casters.closeFrame()
  // Neither kept nor given again once the frame closed.
  expect(casters.census(scene)).not.toBe(first)
  casters.openFrame()
  expect(casters.census(scene)).not.toBe(first)
})
