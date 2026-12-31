// Builds the indoor room's own art (issue #435): a barrel, a table and an urn, in
// the wood and metal the stock dungeon pieces do not have. Geometry and PBR
// factors only, no textures: each file stays light and the scene repeats them up
// to its triangle count.
//
//   pnpm --filter @waica/bench room-art     writes indoor-room/src/art/*.glb
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import * as THREE from 'three'
import { glb, type GlbPart, type GltfMaterial } from './glb-writer.ts'

const ART_DIRECTORY = new URL('../indoor-room/src/art/', import.meta.url)

const OAK: GltfMaterial = {
  name: 'oak', pbrMetallicRoughness: { baseColorFactor: [0.3, 0.15, 0.06, 1], metallicFactor: 0, roughnessFactor: 0.7 },
}
const IRON: GltfMaterial = {
  name: 'iron', pbrMetallicRoughness: { baseColorFactor: [0.4, 0.38, 0.36, 1], metallicFactor: 1, roughnessFactor: 0.45 },
}
const BRASS: GltfMaterial = {
  name: 'brass', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.2, 1], metallicFactor: 1, roughnessFactor: 0.3 },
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

function barrel(): GlbPart[] {
  const lidHeight = BARREL_HEIGHT - 0.06
  const lid = new THREE.CircleGeometry(barrelRadius(lidHeight), 36).rotateX(-Math.PI / 2).translate(0, lidHeight, 0)
  return [
    { material: OAK, geometries: [...Array.from({ length: BARREL_STAVES }, (_, index) => stave(index)), lid] },
    { material: IRON, geometries: [0.12, 0.36, 0.74, 0.98].map(hoop) },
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
function table(): GlbPart[] {
  const ends = [-1.05, 1.05]
  return [{
    material: OAK,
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

function urn(): GlbPart[] {
  const outline = new THREE.SplineCurve(URN_OUTLINE.map(([radius, y]) => new THREE.Vector2(radius, y)))
  const body = new THREE.LatheGeometry(outline.getPoints(40), 48)
  return [{ material: BRASS, geometries: [body, urnHandle(0), urnHandle(Math.PI)] }]
}

function propGlb(name: string, parts: GlbPart[]): Buffer {
  return Buffer.from(glb({ name, parts, generator: 'waica packages/bench/src/generate-room-art.ts' }))
}

/** Every file of indoor-room/src/art/, by name. */
export function roomArt(): Map<string, Buffer> {
  return new Map([
    ['barrel.glb', propGlb('barrel', barrel())],
    ['table.glb', propGlb('table', table())],
    ['urn.glb', propGlb('urn', urn())],
  ])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(ART_DIRECTORY, { recursive: true })
  for (const [file, bytes] of roomArt()) {
    writeFileSync(new URL(file, ART_DIRECTORY), bytes)
    process.stdout.write(`room-art: wrote ${file} (${bytes.length} bytes)\n`)
  }
}
