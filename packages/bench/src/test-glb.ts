// What the tests of the generated art read of a glb, through the loader the engine uses.
import { parseGlbDocument } from '@waica/engine'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

type GlbMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>

function isMesh(object: THREE.Object3D): object is GlbMesh {
  return 'isMesh' in object
}

/** The meshes of a glb, read by the loader the engine uses. */
export async function loadMeshes(bytes: Uint8Array): Promise<GlbMesh[]> {
  const { scene } = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
  const meshes: GlbMesh[] = []
  scene.traverse((object) => {
    if (isMesh(object)) meshes.push(object)
  })
  return meshes
}

/** The triangles whose winding and normals disagree: a renderer would cull or light them from the wrong side. */
export function flippedTriangles(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex()
  if (!index) throw new Error('the mesh has no index')
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const vector = (attribute: typeof position, corner: number) => new THREE.Vector3().fromBufferAttribute(attribute, index.getX(corner))
  let flipped = 0
  for (let first = 0; first < index.count; first += 3) {
    const corners = [first, first + 1, first + 2]
    const [a, b, c] = corners.map((corner) => vector(position, corner))
    if (!a || !b || !c) throw new Error('a triangle has three corners')
    const facing = b.sub(a).cross(c.sub(a))
    const shading = corners.reduce((sum, corner) => sum.add(vector(normal, corner)), new THREE.Vector3())
    if (facing.dot(shading) < 0) flipped++
  }
  return flipped
}

/** Every number of a glb's meshes, in file order: positions, normals and indices. */
export async function meshNumbers(bytes: Uint8Array): Promise<number[]> {
  return (await loadMeshes(bytes)).flatMap(({ geometry }) =>
    [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getIndex()].flatMap((attribute) => [...(attribute?.array ?? [])]))
}

/** What a glb is made of, apart from its numbers: its materials and the size of every accessor. */
export function makeup(bytes: Uint8Array): unknown {
  const document = parseGlbDocument(bytes)
  const accessors = document?.accessors as { count: number }[] | undefined
  return { materials: document?.materials, counts: accessors?.map(({ count }) => count) }
}
