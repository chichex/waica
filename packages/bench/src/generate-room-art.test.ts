import { readFileSync } from 'node:fs'
import { parseGlbDocument } from '@waica/engine'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'
import { roomArt } from './generate-room-art.ts'

const ART = [...roomArt()]

function isMesh(object: THREE.Object3D): object is THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  return 'isMesh' in object
}

/** The meshes of a glb, read by the loader the engine uses. */
async function loadMeshes(bytes: Buffer): Promise<THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[]> {
  const { scene } = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
  const meshes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = []
  scene.traverse((object) => {
    if (isMesh(object)) meshes.push(object)
  })
  return meshes
}

/** The triangles whose winding and normals disagree: a renderer would cull or light them from the wrong side. */
function flippedTriangles(geometry: THREE.BufferGeometry): number {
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
async function meshNumbers(bytes: Buffer): Promise<number[]> {
  return (await loadMeshes(bytes)).flatMap(({ geometry }) =>
    [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getIndex()].flatMap((attribute) => [...(attribute?.array ?? [])]))
}

/** What a glb is made of, apart from its numbers: its materials and the size of every accessor. */
function makeup(bytes: Uint8Array): unknown {
  const document = parseGlbDocument(bytes)
  const accessors = document?.accessors as { count: number }[] | undefined
  return { materials: document?.materials, counts: accessors?.map(({ count }) => count) }
}

describe('the art of the indoor room (issue #435)', () => {
  it('is wood that is not metallic, and metal that is', async () => {
    const materials: Record<string, [string, number][]> = {}
    for (const [file, bytes] of ART) {
      materials[file] = (await loadMeshes(bytes)).map(({ material }) => [material.name, material.metalness])
    }

    expect(materials).toEqual({
      'barrel.glb': [['oak', 0], ['iron', 1]],
      'table.glb': [['oak', 0]],
      'urn.glb': [['brass', 1]],
    })
  })

  it.each(ART)('%s faces outwards and stays light', async (_file, bytes) => {
    for (const mesh of await loadMeshes(bytes)) expect(flippedTriangles(mesh.geometry)).toBe(0)
    expect(bytes.byteLength).toBeLessThan(160_000)
  })

  it.each(ART)('%s is committed as the script writes it (pnpm --filter @waica/bench room-art)', async (file, bytes) => {
    const committed = readFileSync(new URL(`../indoor-room/src/art/${file}`, import.meta.url))
    const written = await meshNumbers(bytes)
    // A tolerance, not equality: another Node may round the last digit of a sine its own way.
    const farthest = (await meshNumbers(committed)).reduce((most, value, at) => Math.max(most, Math.abs(value - (written[at] ?? Infinity))), 0)

    expect(makeup(committed)).toEqual(makeup(bytes))
    expect(farthest).toBeLessThan(1e-5)
  })
})
