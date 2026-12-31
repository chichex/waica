// What the copies of a model are drawn with (issue #482, ADR 0078): its meshes joined into one geometry per material, so
// that however many meshes a file has, its copies take one draw call for each of its materials.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import * as THREE from 'three/webgpu'
import { isMesh, type SceneMesh } from './assets/model-geometry.js'
import { MaterialVariants } from './material-variants.js'

/** All that a model draws with one material, where the model draws it. */
export interface ModelPart {
  readonly geometry: THREE.BufferGeometry
  readonly material: THREE.Material
  /** Frees the geometry made for the part. The material stays, also one without tangents, which other copies of the model draw with. */
  dispose(): void
}

/** Whether a skeleton moves any of the model's meshes: what a copy cannot follow. */
export function hasSkin(model: THREE.Object3D): boolean {
  let found = false
  model.traverse((object) => {
    found ||= object instanceof THREE.SkinnedMesh
  })
  return found
}

/** Whether the model draws anything that its copies leave out (see `joinModelParts`). */
export function leavesSomethingOut(model: THREE.Object3D): boolean {
  let found = false
  model.traverse((object) => {
    found ||= object instanceof THREE.Line || object instanceof THREE.Points || object instanceof THREE.InstancedMesh
      || (isMesh(object) && Object.keys(object.geometry.morphAttributes).length > 0)
  })
  return found
}

/** Every attribute of the meshes and its size in the one that has more: a color may come with opacity or without it. */
function layoutOf(meshes: readonly SceneMesh[]): Map<string, number> {
  const layout = new Map<string, number>()
  for (const { geometry } of meshes) {
    for (const [name, { itemSize }] of Object.entries(geometry.attributes)) layout.set(name, Math.max(itemSize, layout.get(name) ?? 0))
  }
  // An instance does not turn them (see withoutTangents).
  layout.delete('tangent')
  return layout
}

/** The triangles of a mesh, counterclockwise as seen from their front once its node has placed them. */
function trianglesOf({ geometry, matrixWorld }: SceneMesh, vertices: number): number[] {
  const { index } = geometry
  // A mirrored node turns its triangles inside out. three draws them the right way round for the node of a mesh, which this one loses.
  const corners = matrixWorld.determinant() < 0 ? [0, 2, 1] : [0, 1, 2]
  const triangles: number[] = []
  for (let first = 0; first + 2 < (index?.count ?? vertices); first += 3) {
    for (const corner of corners) triangles.push(index ? index.getX(first + corner) : first + corner)
  }
  return triangles
}

/** Writes a mesh's attribute over `values`, which hold `size` numbers for each vertex. */
function readAttribute(source: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, values: Float32Array, size: number): void {
  for (let vertex = 0; vertex < source.count; vertex += 1) {
    for (let component = 0; component < source.itemSize; component += 1) {
      values[vertex * size + component] = source.getComponent(vertex, component)
    }
  }
}

/** A mesh's geometry where its node puts it, with every attribute of `layout` as plain numbers: what joining it to others asks for. */
function placedGeometry(mesh: SceneMesh, layout: ReadonlyMap<string, number>): THREE.BufferGeometry {
  const { attributes } = mesh.geometry
  const vertices = attributes.position?.count ?? 0
  const placed = new THREE.BufferGeometry()
  for (const [name, size] of layout) {
    // What a mesh lacks changes nothing: 1 for a color or its opacity, 0 for the rest.
    const values = new Float32Array(vertices * size).fill(name.startsWith('color') ? 1 : 0)
    const source = attributes[name]
    if (source) readAttribute(source, values, size)
    placed.setAttribute(name, new THREE.BufferAttribute(values, size))
  }
  return placed.setIndex(trianglesOf(mesh, vertices)).applyMatrix4(mesh.matrixWorld)
}

/**
 * The material of a file with tangents, for a geometry without them. An
 * instance turns its normals and not its tangents, which would light a turned
 * copy from the wrong side; without them three works them out on the screen.
 * GLTFLoader turns the normal map's green over for a file that has none.
 */
const withoutTangents = new MaterialVariants((variant) => {
  for (const name of ['normalScale', 'clearcoatNormalScale']) {
    const scale: unknown = Reflect.get(variant, name)
    if (scale instanceof THREE.Vector2) scale.y *= -1
  }
})

function partOf(material: THREE.Material, meshes: readonly SceneMesh[]): ModelPart {
  const layout = layoutOf(meshes)
  const pieces = meshes.map((mesh) => placedGeometry(mesh, layout))
  const geometry = mergeGeometries(pieces)
  const hasTangents = meshes.some((mesh) => mesh.geometry.hasAttribute('tangent'))
  return {
    geometry,
    material: hasTangents ? withoutTangents.of(material) : material,
    dispose: () => geometry.dispose(),
  }
}

/**
 * One part for each material of `model`, in the order the model has them.
 * Lines, points, morph targets and what a file draws as GPU instances are left
 * out. `model` stays as it is; nothing of it is freed with the parts.
 */
export function joinModelParts(model: THREE.Object3D): ModelPart[] {
  model.updateMatrixWorld(true)
  const meshes = new Map<THREE.Material, SceneMesh[]>()
  model.traverse((object) => {
    if (!isMesh(object) || object instanceof THREE.InstancedMesh || !object.geometry.hasAttribute('position')) return
    // GLTFLoader makes a mesh for each material, never one with several.
    const [material] = [object.material].flat()
    if (material) meshes.set(material, [...(meshes.get(material) ?? []), object])
  })
  return [...meshes].map(([material, group]) => partOf(material, group))
}
