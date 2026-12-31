// The shapes a Collider is made of (ADR 0072): its own and the extra ones of
// its `shapes`, checked and at its entity's scale, for all who build, measure
// or draw them.
import * as THREE from 'three/webgpu'
import type { ListItemSpec } from '../component.js'
import { eulerOf } from '../entity-transform.js'
import type { Vec3Json } from '../scene-camera-3d.js'
import type { Collider, ColliderShape } from './collider.js'

/** The shapes with sizes of their own: the only ones that `Collider.shapes` may hold. */
type SizedShape = Exclude<ColliderShape, 'mesh' | 'hull'>

const SIZED_SHAPES: readonly SizedShape[] = ['box', 'sphere', 'capsule', 'cylinder']

/** One more shape of a Collider, as its `shapes` lists it; a field it leaves out is a new Collider's. */
export interface ExtraColliderShape {
  shape?: SizedShape
  /** A box's full extents `[x, y, z]`. */
  size?: Vec3Json
  /** A sphere's, capsule's or cylinder's radius. */
  radius?: number
  /** A capsule's or cylinder's total end-to-end height. */
  height?: number
  /** Where the shape sits in the entity's local frame. */
  offset?: Vec3Json
  /** How it is turned there: Euler angles in degrees, order XYZ, as an entity's `rotation`. */
  rotation?: Vec3Json
}

type WholeShape = Required<ExtraColliderShape>

const NEW_SHAPE: WholeShape = { shape: 'box', size: [1, 1, 1], radius: 0.5, height: 1.8, offset: [0, 0, 0], rotation: [0, 0, 0] }

/** What `Collider.params` says of each item of `shapes`. */
export const EXTRA_SHAPE_ITEM = {
  params: {
    shape: { label: 'Shape', options: [...SIZED_SHAPES] },
    size: { label: 'Size', kind: 'vector3' },
    radius: { label: 'Radius', min: 0.01, step: 0.05 },
    height: { label: 'Height', min: 0.01, step: 0.05 },
    offset: { label: 'Offset', kind: 'vector3' },
    rotation: { label: 'Rotation', kind: 'vector3' },
  },
  value: NEW_SHAPE,
} satisfies ListItemSpec

/** The sizes that a shape reads, at its entity's scale. */
type Sizes =
  | { readonly shape: 'box'; readonly size: Vec3Json }
  | { readonly shape: 'sphere'; readonly radius: number }
  | { readonly shape: 'capsule' | 'cylinder'; readonly radius: number; readonly height: number }

/** One shape of a Collider as the engine builds it: its sizes and its place at its entity's scale, in the entity's axes. */
export type PlacedColliderShape = Sizes & { readonly offset: Vec3Json; readonly rotation: THREE.Quaternion }

const isPositive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** Three finite numbers. */
export const isVec3 = (value: unknown): value is Vec3Json => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)

function heightProblem(shape: 'capsule' | 'cylinder', radius: unknown, height: unknown): string | null {
  if (!isPositive(radius) || !isPositive(height)) return `a ${shape} needs a positive radius and height`
  // A shorter capsule would silently become a sphere of diameter 2 * radius, taller than the height declared.
  return shape === 'capsule' && height < 2 * radius ? 'a capsule needs a height of at least twice its radius' : null
}

/** Why Rapier cannot take the sizes that a shape reads (it does not defend itself against a bad one), or null when it can. */
export function sizesProblem({ shape, size, radius, height }: Readonly<Record<'shape' | 'size' | 'radius' | 'height', unknown>>): string | null {
  switch (shape) {
    case 'box':
      return isVec3(size) && size.every(isPositive) ? null : 'a box needs a size of three positive numbers'
    case 'sphere':
      return isPositive(radius) ? null : 'a sphere needs a positive radius'
    case 'capsule':
    case 'cylinder':
      return heightProblem(shape, radius, height)
    case 'mesh':
    case 'hull':
      // No size of its own: `modelShapeSource` says what is wrong with its Model.
      return null
    default:
      return `unknown shape "${String(shape)}"`
  }
}

/** An item of `shapes` with the fields it leaves out; what is not an object stays as it is. */
const filledIn = (item: unknown): unknown => (typeof item === 'object' && item !== null && !Array.isArray(item) ? { ...NEW_SHAPE, ...item } : item)

/** Why an item of `shapes`, its fields filled in, is no shape, or null when it is one. */
function itemProblem(item: unknown): string | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return 'a shape needs to be an object'
  const { shape, size, radius, height, offset, rotation }: Partial<Record<keyof WholeShape, unknown>> = item
  if (!SIZED_SHAPES.some((sized) => sized === shape)) return `an extra shape is one of ${SIZED_SHAPES.join(', ')}; got ${JSON.stringify(shape)}`
  if (!isVec3(offset)) return 'the offset needs three finite numbers'
  if (!isVec3(rotation)) return 'the rotation needs three finite numbers'
  return sizesProblem({ shape, size, radius, height })
}

const isWholeShape = (item: unknown): item is WholeShape => itemProblem(item) === null

/** What is wrong with a Collider's `shapes`, naming the bad one by its place in the list, or null when each is a shape. */
export function extraShapesProblem({ shapes }: { readonly shapes: unknown }): string | null {
  if (!Array.isArray(shapes)) return 'shapes needs to be a list'
  const problems = shapes.flatMap((item, at) => {
    const problem = itemProblem(filledIn(item))
    return problem === null ? [] : [`shapes[${at}]: ${problem}`]
  })
  return problems[0] ?? null
}

/**
 * The sizes of a shape at its entity's scale (inference 9, issue #159): a
 * box's size and a capsule's or cylinder's height scale per axis, a sphere's
 * radius by the largest axis, a capsule's or cylinder's by the larger of x
 * and z. The axes are the shape's own: one that is turned is never sheared
 * (ADR 0072). Null for a shape taken from a Model. Two places repeat this rule
 * for a Collider's own shape and change with it: `sizedExtent`, which measures
 * a walker for the Navigation Grid, and `roundingOf`, in the editor's wires.
 */
function sizesAt({ shape, size, radius, height }: Pick<Collider, 'shape' | 'size' | 'radius' | 'height'>, scale: THREE.Vector3): Sizes | null {
  const [sx, sy, sz] = [Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)]
  switch (shape) {
    case 'mesh':
    case 'hull':
      return null
    case 'box':
      return { shape, size: [size[0] * sx, size[1] * sy, size[2] * sz] }
    case 'sphere':
      return { shape, radius: radius * Math.max(sx, sy, sz) }
    case 'capsule':
    case 'cylinder':
      return { shape, radius: radius * Math.max(sx, sz), height: height * sy }
  }
}

function placed(shape: Pick<Collider, 'shape' | 'size' | 'radius' | 'height' | 'offset'>, scale: THREE.Vector3, rotation = new THREE.Quaternion()): PlacedColliderShape | null {
  const sizes = sizesAt(shape, scale)
  if (!sizes || !isVec3(shape.offset)) return null
  const [x, y, z] = shape.offset
  return { ...sizes, offset: [x * scale.x, y * scale.y, z * scale.z], rotation }
}

/**
 * The shapes of a Collider at its entity's current scale, as the engine builds
 * them: `own`, the one its fields say, or null when it is taken from a Model or
 * its `offset` is not three finite numbers; and `extras`, the ones of its
 * `shapes`, without those that are no shape. The engine builds no body with a
 * bad one, and `validate_project` names it. The sizes of `own` come unchecked.
 */
export function colliderShapes(collider: Collider): { own: PlacedColliderShape | null; extras: PlacedColliderShape[] } {
  const { scale } = collider.entity
  const items: unknown[] = Array.isArray(collider.shapes) ? collider.shapes : []
  const extras = items.map(filledIn).filter(isWholeShape).flatMap((shape) => {
    const extra = placed(shape, scale, new THREE.Quaternion().setFromEuler(eulerOf(shape.rotation)))
    return extra ? [extra] : []
  })
  return { own: placed(collider, scale), extras }
}
