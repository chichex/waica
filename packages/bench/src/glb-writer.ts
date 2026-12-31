// Writes the glbs that this package generates: geometry and PBR factors, no
// textures. It runs in Node, for the files a script commits, and in the page, for
// a piece too heavy to commit, so it uses neither node: modules nor Buffer.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** A glTF material: metallic-roughness factors, with the color linear, as glTF stores it. */
export interface GltfMaterial {
  name: string
  pbrMetallicRoughness: { baseColorFactor: number[]; metallicFactor: number; roughnessFactor: number }
  /** Drawn from behind too, as a leaf or a blade of grass needs. */
  doubleSided?: boolean
}

/** The parts of a model that share a material: one mesh primitive, so one draw call. */
export interface GlbPart {
  material: GltfMaterial
  geometries: THREE.BufferGeometry[]
}

export interface GlbModel {
  name: string
  parts: GlbPart[]
  /** What the file says made it (`asset.generator`). */
  generator: string
}

type Bytes = Uint8Array<ArrayBuffer>

const FLOAT = 5126
const UNSIGNED_SHORT = 5123
const UNSIGNED_INT = 5125
/** With one vertex more, an index could be 0xffff, which restarts a primitive instead of naming a vertex. */
const MAX_UNSIGNED_SHORT_VERTICES = 65_535

/** 'glTF', 'JSON' and 'BIN\0' as little-endian uint32. */
const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942
const GLB_VERSION = 2
const GLB_HEADER_BYTES = 12

function concat(pieces: readonly Uint8Array[]): Bytes {
  const whole = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.byteLength, 0))
  let offset = 0
  for (const piece of pieces) {
    whole.set(piece, offset)
    offset += piece.byteLength
  }
  return whole
}

function uint32s(...values: number[]): Bytes {
  const bytes = new Uint8Array(values.length * 4)
  const view = new DataView(bytes.buffer)
  for (const [index, value] of values.entries()) view.setUint32(index * 4, value, true)
  return bytes
}

/** What `bytes` lacks to end on a multiple of 4, filled with `value`. */
function padding(bytes: Uint8Array, value: number): Bytes {
  return new Uint8Array(-bytes.byteLength & 3).fill(value)
}

/** One glb chunk: its length and type, then its bytes padded to 4 with `filler`. */
function chunk(type: number, bytes: Uint8Array, filler: number): Bytes {
  const body = concat([bytes, padding(bytes, filler)])
  return concat([uint32s(body.byteLength, type), body])
}

function glbFile(document: object, binary: Uint8Array): Bytes {
  const json = new TextEncoder().encode(JSON.stringify(document))
  const chunks = concat([chunk(JSON_CHUNK, json, 0x20), chunk(BIN_CHUNK, binary, 0)])
  return concat([uint32s(GLB_MAGIC, GLB_VERSION, GLB_HEADER_BYTES + chunks.byteLength), chunks])
}

/** The accessors of a glb as they are added, each over a buffer view of its own. */
class GlbBuffer {
  readonly accessors: object[] = []
  readonly bufferViews: object[] = []
  private readonly pieces: Uint8Array[] = []
  private length = 0

  /** Appends `values` and returns the index of the accessor that `description` completes. */
  add(values: Float32Array | Uint16Array | Uint32Array, description: object): number {
    const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
    const filler = padding(bytes, 0)
    this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength })
    this.pieces.push(bytes, filler)
    this.length += bytes.byteLength + filler.byteLength
    return this.accessors.push({ bufferView: this.bufferViews.length - 1, ...description }) - 1
  }

  bytes(): Bytes {
    return concat(this.pieces)
  }
}

/** The mesh primitive of one part; `material` is its index in the glb. */
function primitive(part: GlbPart, material: number, buffer: GlbBuffer): object {
  const geometry = mergeGeometries(part.geometries)
  const index = geometry.getIndex()
  if (!index) throw new Error(`glb-writer: the ${part.material.name} part has no index`)
  const position = geometry.getAttribute('position')
  const bounds = new THREE.Box3().setFromArray(position.array)
  const vertices = { componentType: FLOAT, count: position.count, type: 'VEC3' }
  const wide = position.count > MAX_UNSIGNED_SHORT_VERTICES
  return {
    attributes: {
      POSITION: buffer.add(new Float32Array(position.array), { ...vertices, min: bounds.min.toArray(), max: bounds.max.toArray() }),
      NORMAL: buffer.add(new Float32Array(geometry.getAttribute('normal').array), vertices),
    },
    indices: buffer.add(wide ? new Uint32Array(index.array) : new Uint16Array(index.array), {
      componentType: wide ? UNSIGNED_INT : UNSIGNED_SHORT, count: index.count, type: 'SCALAR',
    }),
    material,
  }
}

/** The bytes of a glb with one mesh, `model.name`, of a primitive per part. */
export function glb({ name, parts, generator }: GlbModel): Bytes {
  const buffer = new GlbBuffer()
  const primitives = parts.map((part, material) => primitive(part, material, buffer))
  const binary = buffer.bytes()
  return glbFile({
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives }],
    materials: parts.map(({ material }) => material),
    accessors: buffer.accessors,
    bufferViews: buffer.bufferViews,
    buffers: [{ byteLength: binary.byteLength }],
  }, binary)
}
