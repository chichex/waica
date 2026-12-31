import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { hasSkin, joinModelParts, leavesSomethingOut, type ModelPart } from './model-parts.js'
import { defined } from './test-support.js'

/** A box of side 1 at `x`. */
function box(material: THREE.Material, x = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  mesh.position.x = x
  return mesh
}

function modelOf(...meshes: THREE.Object3D[]): THREE.Group {
  const model = new THREE.Group()
  model.add(...meshes)
  return model
}

const onlyPart = (model: THREE.Object3D): ModelPart => {
  const [part, ...others] = joinModelParts(model)
  expect(others).toEqual([])
  return defined(part)
}

const trianglesOf = ({ geometry }: ModelPart): number => defined(geometry.index).count / 3

function vertex({ geometry }: ModelPart, name: string, at: number): number[] {
  const attribute = geometry.getAttribute(name)
  return Array.from({ length: attribute.itemSize }, (_, component) => Math.round(attribute.getComponent(at, component) * 1000) / 1000 + 0)
}

/** The volume the triangles enclose: positive only when every face looks outward. */
function enclosed({ geometry }: ModelPart): number {
  const index = defined(geometry.index)
  const corner = (at: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(geometry.getAttribute('position'), index.getX(at))
  let volume = 0
  for (let at = 0; at < index.count; at += 3) volume += corner(at).dot(corner(at + 1).cross(corner(at + 2))) / 6
  return volume
}

/** Whether every normal looks the way its triangle does. */
function facesAgree({ geometry }: ModelPart): boolean {
  const index = defined(geometry.index)
  const at = (name: string, corner: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(geometry.getAttribute(name), index.getX(corner))
  return Array.from({ length: index.count / 3 }, (_, triangle) => triangle * 3).every((first) => {
    const a = at('position', first)
    const facing = at('position', first + 1).sub(a).cross(at('position', first + 2).sub(a)).normalize()
    return facing.dot(at('normal', first)) > 0.99
  })
}

describe('the parts of a model (issue #482)', () => {
  it('are one for each material, whatever its meshes, where their nodes put them', () => {
    const [bark, leaves] = [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]
    const branch = new THREE.Group()
    branch.position.y = 10
    branch.add(box(bark, 5))

    const parts = joinModelParts(modelOf(box(bark), box(leaves, 2), branch))

    expect(parts.map(({ material }) => material)).toEqual([bark, leaves])
    expect(parts.map(trianglesOf)).toEqual([24, 12])
    const [first] = parts
    expect(vertex(defined(first), 'position', 0)).toEqual([0.5, 0.5, 0.5])
    expect(vertex(defined(first), 'position', 24)).toEqual([5.5, 10.5, 0.5])
  })

  it('join meshes with and without an index, a second uv and an opacity in their colors', () => {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true })
    const full = box(material)
    full.geometry.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(48).fill(0.25), 2))
    full.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(96).fill(0.5), 4))
    const plain = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), material)
    plain.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(108).fill(0.75), 3))

    const part = onlyPart(modelOf(full, plain))

    expect(trianglesOf(part)).toBe(24)
    expect([vertex(part, 'uv1', 0), vertex(part, 'uv1', 24)]).toEqual([[0.25, 0.25], [0, 0]])
    expect([vertex(part, 'color', 0), vertex(part, 'color', 24)]).toEqual([[0.5, 0.5, 0.5, 0.5], [0.75, 0.75, 0.75, 1]])
  })
})

describe('the parts of a model, as its file keeps it (issue #482)', () => {
  it('read positions kept as small whole numbers, as a compressed file has them', () => {
    const material = new THREE.MeshStandardMaterial()
    const geometry = new THREE.BufferGeometry()
    // Four numbers a vertex, the last of them for nothing: what an interleaved file looks like.
    const kept = new THREE.InterleavedBuffer(new Int16Array([32767, 0, 0, 0, 0, 32767, 0, 0, 0, 0, 32767, 0]), 4)
    geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(kept, 3, 0, true))
    const mesh = new THREE.Mesh(geometry, material)
    mesh.scale.setScalar(4)
    const part = onlyPart(modelOf(mesh, box(material)))

    expect([0, 1, 2].map((at) => vertex(part, 'position', at))).toEqual([[4, 0, 0], [0, 4, 0], [0, 0, 4]])
  })

  it('keep their front out under a mirrored node, in the triangles and in the normals', () => {
    const mirrored = box(new THREE.MeshStandardMaterial(), 3)
    mirrored.scale.set(-1, 2, 1)

    const part = onlyPart(modelOf(mirrored))

    expect(enclosed(part)).toBeCloseTo(2, 5)
    expect(facesAgree(part)).toBe(true)
  })
})

describe('what the parts of a model leave out and free (issue #482)', () => {
  it('has no part for lines, for GPU instances or for a mesh with nothing to draw', () => {
    const material = new THREE.MeshStandardMaterial()
    const lines = new THREE.LineSegments(new THREE.BoxGeometry(1, 1, 1), new THREE.LineBasicMaterial())
    const instances = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, 3)

    expect(joinModelParts(modelOf(lines, instances, new THREE.Mesh(new THREE.BufferGeometry(), material)))).toEqual([])
  })

  it('drops the tangents, which an instance does not turn, and turns the normal map over on a material of its own', () => {
    const material = new THREE.MeshStandardMaterial({ normalScale: new THREE.Vector2(0.5, 0.5) })
    const mesh = box(material)
    mesh.geometry.setAttribute('tangent', new THREE.BufferAttribute(new Float32Array(96), 4))

    const part = onlyPart(modelOf(mesh))

    expect(part.geometry.hasAttribute('tangent')).toBe(false)
    expect(part.material).not.toBe(material)
    expect((part.material as THREE.MeshStandardMaterial).normalScale.toArray()).toEqual([0.5, -0.5])
    expect(material.normalScale.toArray()).toEqual([0.5, 0.5])
  })

  it('frees its own geometry and never what is the model’s', () => {
    const material = new THREE.MeshStandardMaterial()
    const mesh = box(material)
    const part = onlyPart(modelOf(mesh))
    const freed: string[] = []
    part.geometry.addEventListener('dispose', () => freed.push('own geometry'))
    mesh.geometry.addEventListener('dispose', () => freed.push('the geometry of the model'))
    material.addEventListener('dispose', () => freed.push('the material of the model'))

    part.dispose()

    expect(freed).toEqual(['own geometry'])
  })

  it('knows a skeleton anywhere in the model', () => {
    const material = new THREE.MeshStandardMaterial()
    const deep = new THREE.Group()
    deep.add(new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 1, 1), material))

    expect(hasSkin(modelOf(box(material)))).toBe(false)
    expect(hasSkin(modelOf(box(material), deep))).toBe(true)
  })
})

it('has one material without tangents for whoever joins the model, freed with the one of the model (issue #490)', () => {
  const material = new THREE.MeshStandardMaterial()
  const mesh = box(material)
  mesh.geometry.setAttribute('tangent', new THREE.BufferAttribute(new Float32Array(96), 4))
  const [first, again] = [onlyPart(modelOf(mesh)), onlyPart(modelOf(mesh))]
  const freed: string[] = []
  first.material.addEventListener('dispose', () => freed.push('without tangents'))
  expect(again.material).toBe(first.material)

  first.dispose()
  expect(freed).toEqual([])
  material.dispose()
  expect(freed).toEqual(['without tangents'])
})

describe('what the copies of a model leave out (issue #482)', () => {
  it('knows a model with something that has no part', () => {
    const material = new THREE.MeshStandardMaterial()
    const morphed = box(material)
    morphed.geometry.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(3), 3)]
    for (const left of [new THREE.LineSegments(), new THREE.Points(), new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 2), morphed]) {
      expect(leavesSomethingOut(modelOf(box(material), modelOf(left)))).toBe(true)
    }
    expect(leavesSomethingOut(modelOf(box(material)))).toBe(false)
  })
})
