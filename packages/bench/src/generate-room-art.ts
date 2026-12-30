// Builds the indoor room's own art (issue #435): a barrel, a table and an urn, in
// the wood and metal the stock dungeon pieces do not have. Geometry and PBR
// factors only, no textures: each file stays light and the scene repeats them up
// to its triangle count.
//
//   pnpm --filter @waica/bench room-art     writes indoor-room/src/art/*.glb
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const ART_DIRECTORY = new URL('../indoor-room/src/art/', import.meta.url)

/** glTF metallic-roughness factors; the colors are linear, as glTF stores them. */
const MATERIALS = {
  oak: { baseColorFactor: [0.3, 0.15, 0.06, 1], metallicFactor: 0, roughnessFactor: 0.7 },
  iron: { baseColorFactor: [0.4, 0.38, 0.36, 1], metallicFactor: 1, roughnessFactor: 0.45 },
  brass: { baseColorFactor: [0.8, 0.5, 0.2, 1], metallicFactor: 1, roughnessFactor: 0.3 },
}

/** The parts of a prop that share a material: one mesh primitive, so one draw call. */
interface PropPart {
  material: keyof typeof MATERIALS
  geometries: THREE.BufferGeometry[]
}

type Vec3 = [number, number, number]

function box(size: Vec3, center: Vec3): THREE.BufferGeometry {
  return new THREE.BoxGeometry(...size).translate(...center)
}

const BARREL_HEIGHT = 1.1
const BARREL_STAVES = 18
const STAVE_THICKNESS = 0.03

/** The barrel's radius at height `y`, to the middle of its staves: widest halfway up. */
function barrelRadius(y: number): number {
  const fromMiddle = (2 * y) / BARREL_HEIGHT - 1
  return 0.36 + 0.09 * (1 - fromMiddle ** 2)
}

/** A plank bent to the barrel's curve: built flat with its `x` as an angle, then wrapped around the axis. */
function stave(index: number): THREE.BufferGeometry {
  const slot = (2 * Math.PI) / BARREL_STAVES
  // 4% short of its slot: the groove that tells one plank from the next.
  const geometry = new THREE.BoxGeometry(slot * 0.96, BARREL_HEIGHT, STAVE_THICKNESS, 3, 10, 1)
  const position = geometry.getAttribute('position')
  for (let vertex = 0; vertex < position.count; vertex++) {
    const angle = index * slot + position.getX(vertex)
    const y = position.getY(vertex) + BARREL_HEIGHT / 2
    const radius = barrelRadius(y) + position.getZ(vertex)
    position.setXYZ(vertex, Math.sin(angle) * radius, y, Math.cos(angle) * radius)
  }
  geometry.computeVertexNormals()
  return geometry
}

/** A flattened ring around the staves at height `y`. */
function hoop(y: number): THREE.BufferGeometry {
  return new THREE.TorusGeometry(barrelRadius(y) + STAVE_THICKNESS / 2, 0.012, 6, 40)
    .rotateX(Math.PI / 2)
    .scale(1, 2.5, 1)
    .translate(0, y, 0)
}

function barrel(): PropPart[] {
  const lidHeight = BARREL_HEIGHT - 0.06
  const lid = new THREE.CircleGeometry(barrelRadius(lidHeight), 36).rotateX(-Math.PI / 2).translate(0, lidHeight, 0)
  return [
    { material: 'oak', geometries: [...Array.from({ length: BARREL_STAVES }, (_, index) => stave(index)), lid] },
    { material: 'iron', geometries: [0.12, 0.36, 0.74, 0.98].map(hoop) },
  ]
}

const LEG_HEIGHT = 0.82
const LEG_RINGS = 20

/** A leg turned on a lathe: three beads from the floor to the table top. */
function turnedLeg(x: number, z: number): THREE.BufferGeometry {
  const outline = Array.from({ length: LEG_RINGS + 1 }, (_, ring) => {
    const along = ring / LEG_RINGS
    return new THREE.Vector2(0.05 + 0.015 * Math.cos(along * 6 * Math.PI), along * LEG_HEIGHT)
  })
  return new THREE.LatheGeometry(outline, 24).translate(x, 0, z)
}

/** A 2.6 × 1.1 table, 0.88 high: five planks on two battens, four turned legs and an H of rails. */
function table(): PropPart[] {
  const ends = [-1.05, 1.05]
  return [{
    material: 'oak',
    geometries: [
      ...[-0.44, -0.22, 0, 0.22, 0.44].map((z) => box([2.6, 0.06, 0.212], [0, 0.85, z])),
      ...ends.map((x) => box([0.14, 0.06, 1], [x, 0.79, 0])),
      ...ends.map((x) => box([0.06, 0.08, 0.8], [x, 0.25, 0])),
      box([2.1, 0.08, 0.06], [0, 0.25, 0]),
      ...ends.flatMap((x) => [turnedLeg(x, -0.4), turnedLeg(x, 0.4)]),
    ],
  }]
}

/** The urn's outline as [radius, height]: up the outside from the foot to the lip, then down into the neck. */
const URN_OUTLINE: [number, number][] = [
  [0.13, 0], [0.15, 0.03], [0.1, 0.09], [0.2, 0.22], [0.28, 0.4], [0.22, 0.56],
  [0.12, 0.63], [0.17, 0.7], [0.15, 0.7], [0.09, 0.62], [0, 0.55],
]

/** Half a ring from the shoulder up to the lip, on the +x side or, turned around, on the -x one. */
function urnHandle(turn: number): THREE.BufferGeometry {
  return new THREE.TorusGeometry(0.11, 0.016, 8, 24, Math.PI)
    .rotateZ(0.42 - Math.PI / 2)
    .translate(0.195, 0.58, 0)
    .rotateY(turn)
}

function urn(): PropPart[] {
  const outline = new THREE.SplineCurve(URN_OUTLINE.map(([radius, y]) => new THREE.Vector2(radius, y)))
  const body = new THREE.LatheGeometry(outline.getPoints(40), 48)
  return [{ material: 'brass', geometries: [body, urnHandle(0), urnHandle(Math.PI)] }]
}

const FLOAT = 5126
const UNSIGNED_SHORT = 5123

/** One glb chunk: its length and type, then its bytes padded to 4 with `padding`. */
function chunk(type: 'JSON' | 'BIN\0', bytes: Buffer, padding: number): Buffer {
  const body = Buffer.concat([bytes, Buffer.alloc(-bytes.length & 3, padding)])
  const header = Buffer.alloc(8)
  header.writeUInt32LE(body.length, 0)
  header.write(type, 4, 'latin1')
  return Buffer.concat([header, body])
}

function glbFile(document: object, binary: Buffer): Buffer {
  const chunks = Buffer.concat([chunk('JSON', Buffer.from(JSON.stringify(document)), 0x20), chunk('BIN\0', binary, 0)])
  const header = Buffer.alloc(12)
  header.write('glTF', 0, 'latin1')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(header.length + chunks.length, 8)
  return Buffer.concat([header, chunks])
}

/** The accessors of a glb as they are added, each over a buffer view of its own. */
class GlbBuffer {
  readonly accessors: object[] = []
  readonly bufferViews: object[] = []
  private readonly pieces: Buffer[] = []
  private length = 0

  /** Appends `values` and returns the index of the accessor that `description` completes. */
  add(values: Float32Array | Uint16Array, description: object): number {
    const bytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength)
    const padding = Buffer.alloc(-bytes.length & 3)
    this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length })
    this.pieces.push(bytes, padding)
    this.length += bytes.length + padding.length
    return this.accessors.push({ bufferView: this.bufferViews.length - 1, ...description }) - 1
  }

  bytes(): Buffer {
    return Buffer.concat(this.pieces)
  }
}

/** The mesh primitive of one part; `material` is its index in the glb. */
function primitive(part: PropPart, material: number, buffer: GlbBuffer): object {
  const geometry = mergeGeometries(part.geometries)
  const index = geometry.getIndex()
  if (!index) throw new Error(`room-art: the ${part.material} part has no index`)
  const position = geometry.getAttribute('position')
  const bounds = new THREE.Box3().setFromArray(position.array)
  const vertices = { componentType: FLOAT, count: position.count, type: 'VEC3' }
  return {
    attributes: {
      POSITION: buffer.add(new Float32Array(position.array), { ...vertices, min: bounds.min.toArray(), max: bounds.max.toArray() }),
      NORMAL: buffer.add(new Float32Array(geometry.getAttribute('normal').array), vertices),
    },
    indices: buffer.add(new Uint16Array(index.array), { componentType: UNSIGNED_SHORT, count: index.count, type: 'SCALAR' }),
    material,
  }
}

function glb(name: string, parts: PropPart[]): Buffer {
  const buffer = new GlbBuffer()
  const primitives = parts.map((part, material) => primitive(part, material, buffer))
  const binary = buffer.bytes()
  return glbFile({
    asset: { version: '2.0', generator: 'waica packages/bench/src/generate-room-art.ts' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives }],
    materials: parts.map(({ material }) => ({ name: material, pbrMetallicRoughness: MATERIALS[material] })),
    accessors: buffer.accessors,
    bufferViews: buffer.bufferViews,
    buffers: [{ byteLength: binary.length }],
  }, binary)
}

/** Every file of indoor-room/src/art/, by name. */
export function roomArt(): Map<string, Buffer> {
  return new Map([
    ['barrel.glb', glb('barrel', barrel())],
    ['table.glb', glb('table', table())],
    ['urn.glb', glb('urn', urn())],
  ])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(ART_DIRECTORY, { recursive: true })
  for (const [file, bytes] of roomArt()) {
    writeFileSync(new URL(file, ART_DIRECTORY), bytes)
    process.stdout.write(`room-art: wrote ${file} (${bytes.length} bytes)\n`)
  }
}
