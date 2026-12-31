// The four pieces that the night forest repeats (issue #475): a pine, an old
// broad-leaved tree, a rock and a patch of grass. Geometry and PBR factors only, no
// textures, and always the same ones. The pine, the old tree and the grass have a
// lighter version too, for the ones far from the camera (issue #487). It runs in
// Node, where generate-forest.ts writes the Project's files with it, and in the page,
// which builds the old tree at full detail when the scene loads: that one is too heavy
// to commit.
import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { glb, type GlbPart, type GltfMaterial } from './glb-writer.ts'

/** A number between `min` and `max`, the next of its sequence. */
export type Random = (min: number, max: number) => number

/** A Mulberry32 sequence: the same numbers for the same seed, in Node and in the page. */
export function seededRandom(seed: number): Random {
  let state = seed
  return (min, max) => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return min + (((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * (max - min)
  }
}

type Color = [number, number, number]

/** A rough material with nothing metallic, as all of the forest is. */
function matte(name: string, color: Color): GltfMaterial {
  return { name, pbrMetallicRoughness: { baseColorFactor: [...color, 1], metallicFactor: 0, roughnessFactor: 0.95 } }
}

const BARK = matte('bark', [0.12, 0.08, 0.05])
const STONE = matte('stone', [0.2, 0.2, 0.22])
const NEEDLES: GltfMaterial = { ...matte('needles', [0.03, 0.1, 0.05]), doubleSided: true }
const LEAVES: GltfMaterial = { ...matte('leaves', [0.08, 0.13, 0.03]), doubleSided: true }
const GRASS: GltfMaterial = { ...matte('grass', [0.06, 0.15, 0.04]), doubleSided: true }

function pieceGlb(name: string, parts: GlbPart[]): Uint8Array<ArrayBuffer> {
  return glb({ name, parts, generator: 'waica packages/bench/src/forest-art.ts' })
}

type Vec3 = readonly [number, number, number]

const UP = new THREE.Vector3(0, 1, 0)

function surface(points: THREE.Vector3[], index: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry().setFromPoints(points).setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** A blade or a leaf, before it is sized, turned and put in its place. */
interface PieceShape {
  corners: readonly Vec3[]
  /** Three corners per triangle, by their place in `corners`. */
  triangles: readonly number[]
}

interface LooseShape {
  /** Three corners per triangle, by their place in what `corners` returns. */
  triangles: readonly number[]
  /** The corners of the next piece. */
  corners: () => THREE.Vector3[]
}

/** One surface of `count` pieces that do not touch: the blades of a patch, the leaves of a twig. */
function loosePieces(count: number, { triangles, corners }: LooseShape): THREE.BufferGeometry {
  const points: THREE.Vector3[] = []
  const index: number[] = []
  for (let piece = 0; piece < count; piece++) {
    for (const corner of triangles) index.push(points.length + corner)
    points.push(...corners())
  }
  return surface(points, index)
}

/** The side of the square that a patch of grass covers. */
export const GRASS_PATCH_SIDE = 3.2
const BLADES = 1600
/** A blade as [across, up, forward]: two corners on the ground, two halfway up and the tip. */
const BLADE: PieceShape = {
  corners: [[-1, 0, 0], [1, 0, 0], [-0.7, 0.55, 0.3], [0.7, 0.55, 0.3], [0, 1, 1]],
  triangles: [0, 1, 2, 2, 1, 3, 2, 3, 4],
}
/** The same blade in one triangle, wider by what it takes to cover as much. */
const FAR_BLADE: PieceShape = { corners: [[-1.25, 0, 0], [1.25, 0, 0], [0, 1, 1]], triangles: [0, 1, 2] }

function bladeCorners({ corners }: PieceShape, random: Random): THREE.Vector3[] {
  const half = GRASS_PATCH_SIDE / 2
  const root = new THREE.Vector3(random(-half, half), 0, random(-half, half))
  const turn = random(0, 2 * Math.PI)
  const height = random(0.2, 0.48)
  const size = new THREE.Vector3(random(0.02, 0.035), height, height * random(0.15, 0.6))
  return corners.map((corner) => new THREE.Vector3(...corner).multiply(size).applyAxisAngle(UP, turn).add(root))
}

function grassOf(name: string, blade: PieceShape): Uint8Array<ArrayBuffer> {
  const random = seededRandom(1)
  const blades = loosePieces(BLADES, { triangles: blade.triangles, corners: () => bladeCorners(blade, random) })
  return pieceGlb(name, [{ material: GRASS, geometries: [blades] }])
}

export const grassGlb = (): Uint8Array<ArrayBuffer> => grassOf('grass', BLADE)
/** The lighter patch: every blade where the other has it, in a third of the triangles. */
export const grassFarGlb = (): Uint8Array<ArrayBuffer> => grassOf('grass-far', FAR_BLADE)

/** A ball of radius 1 cut by random planes, then flattened: every vertex slides along its own radius, so no triangle folds. */
export function rockGlb(): Uint8Array<ArrayBuffer> {
  const random = seededRandom(2)
  const cuts = Array.from({ length: 14 }, () => ({
    normal: new THREE.Vector3(random(-1, 1), random(-1, 1), random(-1, 1)).normalize(), depth: random(0.62, 0.9),
  }))
  // On its own each triangle has three corners of its own; only their positions are shared.
  const ball = new THREE.IcosahedronGeometry(1, 9).deleteAttribute('uv').deleteAttribute('normal')
  const rock = mergeVertices(ball)
  const position = rock.getAttribute('position')
  const point = new THREE.Vector3()
  for (let vertex = 0; vertex < position.count; vertex++) {
    point.fromBufferAttribute(position, vertex)
    const reach = Math.min(...cuts.map(({ normal, depth }) => depth / Math.max(normal.dot(point), depth)))
    position.setXYZ(vertex, point.x * reach, point.y * reach * 0.7, point.z * reach * 0.85)
  }
  rock.computeVertexNormals()
  return pieceGlb('rock', [{ material: STONE, geometries: [rock] }])
}

const PINE_TIERS = 16
/** Around a tier: the tip of a branch, the notch before the next one, and so on. */
const TIER_SIDES = 56

/** How finely a pine is built. The rim of every tier is the same at any detail, and so is what the pine looks like against the sky. */
interface PineDetail {
  /** From the trunk to the rim of a tier. */
  rings: number
  /** Around the trunk, and along it. */
  trunkSides: number
  trunkSegments: number
}

const PINE_FULL: PineDetail = { rings: 4, trunkSides: 14, trunkSegments: 5 }
const PINE_FAR: PineDetail = { rings: 1, trunkSides: 5, trunkSegments: 1 }

/** One tier of a pine: a drooping skirt of needles around the trunk. `along` goes from 0, the lowest, to 1. */
function needleTier(along: number, rings: number, random: Random): THREE.BufferGeometry {
  const top = 1.5 + 5.6 * along
  const reach = 0.25 + 1.6 * (1 - along)
  const drop = 0.5 + 0.7 * (1 - along)
  const turn = random(0, 2 * Math.PI)
  // Shallower notches towards the top, where the tips are so close that deep ones would make creases too sharp to light.
  const notch = 0.7 + 0.15 * along
  const spokes = Array.from({ length: TIER_SIDES }, (_, side) => reach * (side % 2 === 0 ? random(0.9, 1.1) : random(notch - 0.05, notch + 0.05)))
  const points: THREE.Vector3[] = []
  const index: number[] = []
  for (let ring = 0; ring <= rings; ring++) {
    const out = ring / rings
    for (const [side, spoke] of spokes.entries()) {
      const corner = points.length
      const next = corner - side + ((side + 1) % TIER_SIDES)
      if (ring < rings) index.push(corner, corner + TIER_SIDES, next + TIER_SIDES)
      // With one ring this one would be a sliver from the trunk to the rim, too thin to see.
      if (ring < rings && rings > 1) index.push(corner, next + TIER_SIDES, next)
      points.push(new THREE.Vector3().setFromCylindricalCoords(0.04 + out * spoke, turn + (2 * Math.PI * side) / TIER_SIDES, top - drop * out ** 1.4))
    }
  }
  return surface(points, index)
}

function pineOf(name: string, { rings, trunkSides, trunkSegments }: PineDetail): Uint8Array<ArrayBuffer> {
  const random = seededRandom(3)
  const trunk = new THREE.CylinderGeometry(0.05, 0.2, 7, trunkSides, trunkSegments, true).translate(0, 3.4, 0)
  const tiers = Array.from({ length: PINE_TIERS }, (_, tier) => needleTier(tier / (PINE_TIERS - 1), rings, random))
  return pieceGlb(name, [{ material: BARK, geometries: [trunk] }, { material: NEEDLES, geometries: tiers }])
}

/** The light tree: a pine 7 high. */
export const treeGlb = (): Uint8Array<ArrayBuffer> => pineOf('tree', PINE_FULL)
/** The lighter pine: the same tiers, each one flat from the trunk to its rim, in an eighth of the triangles. */
export const treeFarGlb = (): Uint8Array<ArrayBuffer> => pineOf('tree-far', PINE_FAR)

/** A leaf folded along its middle, as [across, along, up], of length 1. */
const LEAF: PieceShape = { corners: [[0, 0, 0], [0.32, 0.5, 0.12], [0, 1, 0], [-0.32, 0.5, 0.12]], triangles: [0, 1, 2, 0, 2, 3] }
/** A leaf in one triangle, so a far tree has twice the leaves that it would have of two for the same triangles. */
const FAR_LEAF: PieceShape = { corners: [[0, 0, 0], [0.5, 0.7, 0.1], [-0.3, 1, 0]], triangles: [0, 1, 2] }

/** How finely the old tree is built. Its branches grow the same way at any detail: only their roundness and the leaves change. */
export interface TreeDetail {
  /** Around a branch, and along it. */
  sides: number
  segments: number
  leavesPerTwig: number
  /** The length of a leaf: fewer of them are larger, so the crown stays about as full. */
  leafSize: number
  leaf: PieceShape
}

/** About 165,000 triangles: what the scene draws near the camera. */
export const OLD_TREE_FULL: TreeDetail = { sides: 16, segments: 10, leavesPerTwig: 525, leafSize: 0.2, leaf: LEAF }
/** Under a fifth of them: what the scene draws far from the camera. With half these leaves, twice as large, they show as torn paper. */
export const OLD_TREE_FAR: TreeDetail = { sides: 4, segments: 2, leavesPerTwig: 252, leafSize: 0.276, leaf: FAR_LEAF }
/** Under 6,000: the file that the Project commits. */
export const OLD_TREE_LIGHT: TreeDetail = { sides: 5, segments: 2, leavesPerTwig: 10, leafSize: 1.1, leaf: LEAF }

/** What grows at each level, from the trunk to the twigs, which carry the leaves. */
const GROWTH = [{ length: 4.4, forks: 7 }, { length: 3.8, forks: 4 }, { length: 2.3, forks: 4 }, { length: 1.5, forks: 0 }]
/** The angle between a fork and the next one around the branch. */
const FORK_TURN = 2.4

interface Shoot {
  level: number
  from: THREE.Vector3
  direction: THREE.Vector3
  radius: number
}

interface Branch {
  path: THREE.QuadraticBezierCurve3
  radius: number
  tipRadius: number
  isTwig: boolean
}

/** Where the fork at `along` of a branch starts and points: away from the branch, and a little up. */
function forkOf({ path, radius }: Branch, { along, turn, spread }: { along: number; turn: number; spread: number }): Omit<Shoot, 'level'> {
  const tangent = path.getTangent(along)
  const across = Math.abs(tangent.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP
  const hinge = new THREE.Vector3().crossVectors(tangent, across).normalize().applyAxisAngle(tangent, turn)
  const direction = tangent.applyAxisAngle(hinge, spread)
  direction.y += 0.15
  return { from: path.getPoint(along), direction: direction.normalize(), radius: radius * 0.42 }
}

/** The branch that `shoot` grows into, and all that fork from it. */
function grow({ level, from, direction, radius }: Shoot, random: Random): Branch[] {
  const { length, forks } = GROWTH[level] ?? { length: 0, forks: 0 }
  const reach = length * random(0.85, 1.15)
  const to = from.clone().addScaledVector(direction, reach)
  const bend = new THREE.Vector3(random(-1, 1), random(-0.4, 1), random(-1, 1)).multiplyScalar(reach * 0.16)
  const path = new THREE.QuadraticBezierCurve3(from, from.clone().lerp(to, 0.5).add(bend), to)
  const branch: Branch = { path, radius, tipRadius: radius * 0.45, isTwig: forks === 0 }
  const branches = [branch]
  for (let fork = 1; fork <= forks; fork++) {
    const place = { along: 0.45 + (0.55 * fork) / forks, turn: fork * FORK_TURN + random(-0.3, 0.3), spread: random(0.55, 1) }
    branches.push(...grow({ level: level + 1, ...forkOf(branch, place) }, random))
  }
  return branches
}

/** A tube along the branch, thinner towards its tip. */
function branchTube({ path, radius, tipRadius }: Branch, { sides, segments }: TreeDetail): THREE.BufferGeometry {
  const tube = new THREE.TubeGeometry(path, segments, 1, sides)
  const position = tube.getAttribute('position')
  const point = new THREE.Vector3()
  for (let vertex = 0; vertex < position.count; vertex++) {
    const along = Math.floor(vertex / (sides + 1)) / segments
    const center = path.getPointAt(along)
    point.fromBufferAttribute(position, vertex).sub(center).multiplyScalar(THREE.MathUtils.lerp(radius, tipRadius, along)).add(center)
    position.setXYZ(vertex, point.x, point.y, point.z)
  }
  return tube
}

function leafCorners({ path }: Branch, { leaf, leafSize }: TreeDetail, random: Random): THREE.Vector3[] {
  const stem = path.getPoint(random(0.2, 1)).add(new THREE.Vector3(random(-0.55, 0.55), random(-0.4, 0.4), random(-0.55, 0.55)))
  const turn = new THREE.Euler(random(-1.2, 1.2), random(0, 2 * Math.PI), random(-1.2, 1.2))
  const size = leafSize * random(0.7, 1.2)
  return leaf.corners.map((corner) => new THREE.Vector3(...corner).multiplyScalar(size).applyEuler(turn).add(stem))
}

/** The heavy tree: broad-leaved, about 10 high and as wide. */
export function oldTreeGlb(detail: TreeDetail): Uint8Array<ArrayBuffer> {
  const branches = grow({ level: 0, from: new THREE.Vector3(0, -0.2, 0), direction: UP, radius: 0.42 }, seededRandom(4))
  const random = seededRandom(5)
  const crown = branches.filter(({ isTwig }) => isTwig).map((twig) =>
    loosePieces(detail.leavesPerTwig, { triangles: detail.leaf.triangles, corners: () => leafCorners(twig, detail, random) }))
  return pieceGlb('old-tree', [
    { material: BARK, geometries: branches.map((branch) => branchTube(branch, detail)) },
    { material: LEAVES, geometries: crown },
  ])
}
