import * as THREE from 'three/webgpu'

/**
 * The triangles of a glTF file, for what needs its shape and does not draw it
 * (issue #466): a Collider that takes the shape of its Model, the box a
 * behavior measures it by and the wire the editor draws. They are where the
 * file is drawn: its nodes' transforms are applied, and a skinned mesh is in
 * the pose it was built in. Shared by everything that uses the file, so
 * nobody changes them.
 */
export interface ModelGeometry {
  /** `x, y, z` of every vertex, in the frame of the entity that draws the file, before that entity's scale. */
  readonly vertices: Float32Array
  /** The three vertices of every triangle, counterclockwise as seen from its front. */
  readonly indices: Uint32Array
  /** The box around the vertices; empty when there are none. */
  readonly bounds: THREE.Box3
  /** Why there are no triangles, to follow "the file", such as `failed to load`; null when there are. */
  readonly problem: string | null
}

export type SceneMesh = THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>

export function isMesh(object: THREE.Object3D): object is SceneMesh {
  return object instanceof THREE.Mesh
}

/** Whether an index names one of `count` vertices: a damaged file may name one past them, or a negative one. */
const isVertex = (index: number, count: number): boolean => Number.isInteger(index) && index >= 0 && index < count

/** What is collected of a file, mesh by mesh. */
interface Triangles {
  readonly vertices: number[]
  readonly indices: number[]
}

/** Adds a mesh's vertices and triangles, where it is drawn. */
function addMesh(mesh: SceneMesh, { vertices, indices }: Triangles): void {
  const { index, attributes } = mesh.geometry
  const { position } = attributes
  if (!position) return
  const first = vertices.length / 3
  const vertex = new THREE.Vector3()
  for (let at = 0; at < position.count; at += 1) {
    mesh.getVertexPosition(at, vertex).applyMatrix4(mesh.matrixWorld)
    vertices.push(vertex.x, vertex.y, vertex.z)
  }
  // A mirrored node turns its triangles inside out; three draws them the right way round, and so do these.
  const corners = mesh.matrixWorld.determinant() < 0 ? [0, 2, 1] : [0, 1, 2]
  const count = index?.count ?? position.count
  for (let at = 0; at + 2 < count; at += 3) {
    for (const corner of corners) {
      const own = index ? index.getX(at + corner) : at + corner
      if (!isVertex(own, position.count)) throw new RangeError(`a triangle of "${mesh.name}" names vertex ${own} of ${position.count}`)
      indices.push(first + own)
    }
  }
}

const noTriangles = (problem: string): ModelGeometry => ({ vertices: new Float32Array(), indices: new Uint32Array(), bounds: new THREE.Box3(), problem })

/**
 * Reads the triangles of a parsed glTF, or none for a file that failed to
 * load (`null`) or draws none. A damaged file, with a triangle that names a
 * vertex it lacks, a skin that names a bone it lacks or a vertex that is not
 * three finite numbers, counts as having none, and `problem` says why: Rapier
 * would not refuse it, it would break. What the file draws as GPU instances is left out: its one mesh
 * is drawn at each instance and never where its node is. `scene` is the file
 * as it was parsed, never a consumer's clone, which an Animator may have posed.
 */
export function readModelGeometry(scene: THREE.Object3D | null): ModelGeometry {
  if (!scene) return noTriangles('failed to load')
  const found: Triangles = { vertices: [], indices: [] }
  scene.updateMatrixWorld(true)
  try {
    scene.traverse((object) => {
      if (isMesh(object) && !(object instanceof THREE.InstancedMesh)) addMesh(object, found)
    })
  } catch (error: unknown) {
    return noTriangles(`is damaged: ${error instanceof Error ? error.message : String(error)}`)
  }
  const vertices = new Float32Array(found.vertices)
  if (found.indices.length === 0) return noTriangles('has no triangles')
  if (!vertices.every(Number.isFinite)) return noTriangles('is damaged: a vertex is not three finite numbers')
  return { vertices, indices: new Uint32Array(found.indices), bounds: new THREE.Box3().setFromArray(vertices), problem: null }
}
