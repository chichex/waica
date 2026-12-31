import * as THREE from 'three/webgpu'
import type { HeightmapFields } from '../heightmap-fields.js'
import type { HeightmapImage } from './heightmap-png.js'
import type { ModelGeometry } from './model-geometry.js'

type GroundSize = Pick<HeightmapFields, 'width' | 'length' | 'maxHeight' | 'texturePeriod'>

function gridIndices({ width, height }: HeightmapImage): Uint32Array {
  const indices = new Uint32Array((width - 1) * (height - 1) * 6)
  let at = 0
  for (let row = 0; row < height - 1; row += 1) {
    for (let col = 0; col < width - 1; col += 1) {
      const nw = row * width + col
      const sw = nw + width
      // Viewed from above, both triangles face up; their diagonal goes from NE to SW.
      indices[at++] = nw
      indices[at++] = sw
      indices[at++] = nw + 1
      indices[at++] = nw + 1
      indices[at++] = sw
      indices[at++] = sw + 1
    }
  }
  return indices
}

/** One box-filter pass over the original samples, clipping the neighbourhood at the image edges. */
function softenSamples({ samples, width, height }: HeightmapImage): Float32Array {
  return samples.map((_, at) => {
    const row = Math.floor(at / width)
    const col = at % width
    let sum = 0
    let count = 0
    for (let y = Math.max(0, row - 1); y <= Math.min(height - 1, row + 1); y += 1) {
      for (let x = Math.max(0, col - 1); x <= Math.min(width - 1, col + 1); x += 1) {
        sum += samples[y * width + x] ?? 0
        count += 1
      }
    }
    return sum / count
  })
}

interface GroundMesh {
  readonly geometry: THREE.BufferGeometry
  readonly surface: ModelGeometry
}

/** Build the per-entity mesh and expose the very same triangles to collision and picking. */
export function fitHeightmap(image: HeightmapImage, size: GroundSize): GroundMesh {
  const vertices = new Float32Array(image.samples.length * 3)
  const uvs = new Float32Array(image.samples.length * 2)
  const repeatsX = size.width / size.texturePeriod
  const repeatsZ = size.length / size.texturePeriod
  const samples = image.depth === 8 ? softenSamples(image) : image.samples
  for (let pixel = 0; pixel < samples.length; pixel += 1) {
    const u = (pixel % image.width) / (image.width - 1)
    const v = Math.floor(pixel / image.width) / (image.height - 1)
    vertices[pixel * 3] = (u - 0.5) * size.width
    vertices[pixel * 3 + 1] = (samples[pixel] ?? 0) * size.maxHeight
    vertices[pixel * 3 + 2] = (v - 0.5) * size.length
    uvs[pixel * 2] = u * repeatsX
    uvs[pixel * 2 + 1] = (1 - v) * repeatsZ
  }
  const indices = gridIndices(image)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  const bounds = new THREE.Box3().setFromArray(vertices)
  geometry.boundingBox = bounds
  return { geometry, surface: { vertices, indices, bounds, problem: null } }
}
