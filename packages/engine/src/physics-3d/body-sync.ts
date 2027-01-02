import type { ModelGeometry } from '../assets/model-geometry.js'
import type { Collider, ColliderShape } from '../components/collider.js'
import { colliderShapes, extraShapesProblem, isVec3, sizesProblem, type PlacedColliderShape } from '../components/collider-shapes.js'
import { RIGID_BODY_TYPES, RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import { modelShapeDesc, type PlacedShape } from './model-shape.js'
import type { RapierBody, RapierBodyDesc, RapierCollider, RapierColliderDesc, RapierModule, RapierWorld } from './rapier-module.js'

/** Rapier's three body types, as the Runtime Snapshot names them. */
export type BodyKind = 'fixed' | 'dynamic' | 'kinematic'

/** A thing per shape of a body: its Collider's own shape first, then the extra ones (ADR 0072). */
type PerShape<T> = readonly [own: T, ...extras: T[]]

/** What a body is built from: the entity and the Collider and RigidBody components it has. */
export interface BodyParts {
  readonly entity: Entity
  readonly collider: Collider
  readonly rigid: RigidBody | null
  readonly platform?: boolean
  /** The triangles of the Model beside it, for a Collider that takes its shape from them; null for any other. */
  readonly geometry: ModelGeometry | null
  readonly translationOnly?: boolean
}

/** One entity's body in the world: its components and the Rapier handles built from them. */
export interface BodyRecord {
  readonly entity: Entity
  readonly collider: Collider
  readonly rigid: RigidBody | null
  readonly kind: BodyKind
  readonly platform: boolean
  readonly translationOnly: boolean
  /** Whether its Rapier colliders were built as sensors; frozen here because `Collider.sensor` is a plain field a script may flip later. */
  readonly sensor: boolean
  /** The `shape` of the Collider it was built with, then those of its extra shapes; frozen for the same reason. */
  readonly forms: PerShape<ColliderShape>
  /** What Rapier built it from, to build it again just as it was (`copyBody`). */
  readonly descs: { readonly body: RapierBodyDesc; readonly colliders: PerShape<RapierColliderDesc> }
  /** A solid fixed body: the only kind a multi-floor plan stands on. Its bounds are measured when first asked for. */
  readonly terrain: boolean
  readonly body: RapierBody
  /** The Collider's own shape, the only one a kinematic body walks with (ADR 0072). */
  readonly shape: RapierCollider
  /** Every shape of the body, that one first. */
  readonly shapes: PerShape<RapierCollider>
  /** Whether a kinematic body stands on something after the last step; written by the character controller. */
  grounded: boolean
  /**
   * Whether something facing up held a kinematic body after the last step: its
   * ground, or an edge or slope too steep to stand on. The next step snaps it
   * down from there (issue #336). Null before its first step and after a
   * teleport, when the next step looks first. Written by the character controller.
   */
  footing: boolean | null
  /** Handle of the actual supporting shape, only while grounded. */
  groundShape?: number
  /** A kinematic body's vertical velocity (units per second), integrated by the character controller. */
  vy: number
  /** A kinematic body's movement over the last step, per second. */
  velocity: { x: number; y: number; z: number }
  /** What a kinematic body moves on x and z on the next step on top of its desired velocity (issue #207: root motion); the step clears it. */
  displacement: { x: number; z: number }
}

const isUnitInterval = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1

/** Why this Collider cannot become a body's shapes, or null when it can: one bad extra shape is enough (ADR 0072). */
export function colliderProblem(collider: Pick<Collider, 'offset' | 'friction' | 'restitution' | 'shape' | 'size' | 'radius' | 'height' | 'shapes'>): string | null {
  if (!isVec3(collider.offset)) return 'the offset needs three finite numbers'
  if (!isUnitInterval(collider.friction) || !isUnitInterval(collider.restitution)) return 'friction and restitution need numbers from 0 to 1'
  return sizesProblem(collider) ?? extraShapesProblem(collider)
}

const MIN_MASS = RigidBody.params.mass.min

/** Why this RigidBody cannot become a Rapier body, or null when it can (the mirror of `colliderProblem`). */
export function rigidBodyProblem(rigid: Pick<RigidBody, 'type' | 'mass' | 'gravityScale' | 'linearDamping' | 'angularDamping' | 'velocity'>): string | null {
  if (!RIGID_BODY_TYPES.includes(rigid.type)) return `type must be ${RIGID_BODY_TYPES.join(' or ')}; got ${JSON.stringify(rigid.type)}`
  if (!Number.isFinite(rigid.mass) || rigid.mass < MIN_MASS) return `mass must be at least ${MIN_MASS}`
  if (!Number.isFinite(rigid.gravityScale)) return 'gravityScale must be a finite number'
  for (const [name, value] of [['linearDamping', rigid.linearDamping], ['angularDamping', rigid.angularDamping]] as const) {
    if (!Number.isFinite(value) || value < 0) return `${name} must be at least 0`
  }
  if (!isVec3(rigid.velocity)) return 'velocity must be three finite numbers'
  return null
}

/** The Rapier shape of one with sizes of its own. A capsule's `height` is end to end, so its straight part is the rest. */
function sizedDesc(R: RapierModule, sized: PlacedColliderShape): RapierColliderDesc {
  switch (sized.shape) {
    case 'cylinder':
      return R.ColliderDesc.cylinder(sized.height / 2, sized.radius)
    case 'sphere':
      return R.ColliderDesc.ball(sized.radius)
    case 'capsule':
      return R.ColliderDesc.capsule(Math.max(0, sized.height / 2 - sized.radius), sized.radius)
    case 'box': {
      const [x, y, z] = sized.size
      return R.ColliderDesc.cuboid(x / 2, y / 2, z / 2)
    }
  }
}

const UNIT_SCALE = { x: 1, y: 1, z: 1 }
const NO_ROTATION = { x: 0, y: 0, z: 0, w: 1 }

/** The Rapier shape of a Collider's own: from the triangles of its Model, or from its sizes, centred on its offset. */
function ownShape(R: RapierModule, { entity, collider, geometry, translationOnly }: BodyParts, sized: PlacedColliderShape | null): PlacedShape {
  const { shape } = collider
  if (geometry && (shape === 'mesh' || shape === 'hull')) return modelShapeDesc(R, { shape, geometry }, translationOnly ? UNIT_SCALE : entity.scale)
  if (!sized) throw new TypeError(`a ${shape} is built from its Model`)
  return { desc: sizedDesc(R, sized), centre: { x: 0, y: 0, z: 0 } }
}

/** What Rapier builds each shape of a body from. The Collider's own has all the mass until `shareMass`. */
function colliderDescs(R: RapierModule, parts: BodyParts, { own, extras }: ReturnType<typeof colliderShapes>): PerShape<RapierColliderDesc> {
  const { entity, collider, rigid } = parts
  const { desc, centre } = ownShape(R, parts, own)
  const [ox, oy, oz] = collider.offset
  const { x, y, z } = parts.translationOnly ? UNIT_SCALE : entity.scale
  desc.setTranslation(ox * x + centre.x, oy * y + centre.y, oz * z + centre.z)
  if (rigid) desc.setMass(rigid.mass)
  const others = extras.map((extra) => sizedDesc(R, extra).setTranslation(...extra.offset).setRotation(extra.rotation).setMass(0))
  const shared = (each: RapierColliderDesc): RapierColliderDesc =>
    each
      .setSensor(collider.sensor)
      .setFriction(collider.friction)
      .setRestitution(collider.restitution)
      .setActiveCollisionTypes(activeCollisionTypes(R, collider.sensor))
  return [shared(desc), ...others.map(shared)]
}

const collidersOf = (world: RapierWorld, body: RapierBody, [own, ...extras]: PerShape<RapierColliderDesc>): PerShape<RapierCollider> => [
  world.createCollider(own, body),
  ...extras.map((desc) => world.createCollider(desc, body)),
]

/**
 * Puts its colliders on a body, or takes the body away with the error when
 * Rapier cannot make a shape. Rapier does make a hull of points that all lie on
 * a plane, with no volume to give it an inertia: that one is an error too.
 */
function collidersOn(world: RapierWorld, body: RapierBody, { descs, isHull }: { descs: PerShape<RapierColliderDesc>; isHull: boolean }): PerShape<RapierCollider> {
  try {
    const shapes = collidersOf(world, body, descs)
    if (isHull && !(shapes[0].volume() > 0)) throw new RangeError('its hull has no volume')
    return shapes
  } catch (error: unknown) {
    world.removeRigidBody(body)
    // Points with no hull fail only here, with an error about Rapier's own classes.
    if (isHull && !(error instanceof RangeError)) throw new RangeError('the vertices have no convex hull', { cause: error })
    throw error
  }
}

/**
 * Splits the mass of a body among its shapes by their volume, as in a thing of
 * one material (ADR 0072), and keeps each share in its desc for `copyBody`. The
 * body has them at once, for an impulse before the first step. With no volume
 * to go by, as at a scale of 0, the Collider's own shape keeps it all.
 */
function shareMass(mass: number, body: RapierBody, { descs, shapes }: { descs: PerShape<RapierColliderDesc>; shapes: PerShape<RapierCollider> }): void {
  const total = shapes.reduce((sum, shape) => sum + shape.volume(), 0)
  if (shapes.length === 1 || !(total > 0 && Number.isFinite(total))) return
  shapes.forEach((shape, at) => {
    const share = (mass * shape.volume()) / total
    shape.setMass(share)
    descs[at]?.setMass(share)
  })
  body.recomputeMassPropertiesFromColliders()
}

export function bodyKind(rigid: RigidBody | null): BodyKind {
  if (!rigid) return 'fixed'
  return rigid.type === 'kinematic' ? 'kinematic' : 'dynamic'
}

function bodyDesc(R: RapierModule, { entity, collider, rigid, platform, translationOnly }: BodyParts) {
  const kind = platform ? 'kinematic' : bodyKind(rigid)
  const desc =
    kind === 'dynamic' ? R.RigidBodyDesc.dynamic() : kind === 'kinematic' ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.fixed()
  const { x, y, z } = entity.position
  const q = translationOnly ? NO_ROTATION : entity.node.quaternion
  desc.setTranslation(x, y, z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
  if (kind === 'dynamic' && rigid) {
    // A body the game has just turned on starts at rest (issue #573).
    const [vx, vy, vz] = collider._turnedOn ? [0, 0, 0] : rigid.velocity
    desc
      .setGravityScale(rigid.gravityScale)
      .setLinearDamping(rigid.linearDamping)
      .setAngularDamping(rigid.angularDamping)
      .setLinvel(vx, vy, vz)
    if (rigid.lockRotations) desc.lockRotations()
  }
  if (kind === 'kinematic') desc.lockRotations()
  return desc
}

/**
 * Which pairs Rapier computes contacts for. Its default leaves out every pair
 * with a kinematic body and no dynamic one, so a character standing on the
 * floor or against a wall would never hear `onBodyContact`: solid colliders
 * add the kinematic-fixed and kinematic-kinematic pairs on both sides. A
 * sensor on a fixed or kinematic body must still see the others (ALL leaves
 * fixed-fixed out).
 */
function activeCollisionTypes(R: RapierModule, sensor: boolean): number {
  const { ActiveCollisionTypes: types } = R
  return sensor ? types.ALL | types.FIXED_FIXED : types.DEFAULT | types.KINEMATIC_FIXED | types.KINEMATIC_KINEMATIC
}

/**
 * Builds the entity's body and its colliders, one per shape, from its
 * components and puts them in the world. Static bodies are created once and
 * never follow the entity; a dynamic body is Rapier's from here on. The caller
 * has checked the parts with `colliderProblem` and `rigidBodyProblem`. Throws,
 * leaving nothing in the world, for a Model whose triangles Rapier cannot make
 * a shape of.
 */
export function createBody(R: RapierModule, world: RapierWorld, parts: BodyParts): BodyRecord {
  const { collider, rigid } = parts
  const placed = colliderShapes(collider)
  const descs = { body: bodyDesc(R, parts), colliders: colliderDescs(R, parts, placed) }
  const record = mountBody(world, { parts, descs, forms: [collider.shape, ...placed.extras.map(({ shape }) => shape)] })
  if (rigid) shareMass(rigid.mass, record.body, { descs: descs.colliders, shapes: record.shapes })
  return record
}

interface BodyMount {
  readonly parts: Omit<BodyParts, 'geometry'>
  readonly descs: BodyRecord['descs']
  readonly forms: BodyRecord['forms']
  readonly kind?: BodyKind
  readonly sensor?: boolean
}

/** A prepared body (including each independently placed ragdoll capsule). */
export function mountBody(world: RapierWorld, { parts, descs, forms, kind, sensor = parts.collider.sensor }: BodyMount): BodyRecord {
  const { entity, collider, rigid } = parts
  const effectiveKind = kind ?? (parts.platform ? 'kinematic' : bodyKind(rigid))
  const body = world.createRigidBody(descs.body)
  const shapes = collidersOn(world, body, { descs: descs.colliders, isHull: forms[0] === 'hull' })
  return {
    entity,
    collider,
    rigid,
    kind: effectiveKind,
    platform: parts.platform === true,
    translationOnly: parts.translationOnly === true,
    sensor,
    forms,
    descs,
    terrain: effectiveKind === 'fixed' && !sensor,
    body,
    shape: shapes[0],
    shapes,
    grounded: false,
    footing: null,
    vy: 0,
    velocity: { x: 0, y: 0, z: 0 },
    displacement: { x: 0, z: 0 },
  }
}

/**
 * A body that no step has moved yet, built again in another world: as it was
 * first built, whatever its entity and components say now, and with the
 * velocity and the displacement asked of it since.
 */
export function copyBody(world: RapierWorld, record: BodyRecord): BodyRecord {
  const body = world.createRigidBody(record.descs.body)
  const shapes = collidersOf(world, body, record.descs.colliders)
  if (record.kind === 'dynamic') body.setLinvel(record.body.linvel(), true)
  return { ...record, body, shape: shapes[0], shapes }
}

/** A body's linear velocity: Rapier's for a dynamic one, the measured movement of a kinematic one, none for a fixed one. */
export function bodyVelocity(record: BodyRecord): { x: number; y: number; z: number } {
  if (record.kind === 'kinematic') return { ...record.velocity }
  if (record.kind === 'dynamic') {
    const { x, y, z } = record.body.linvel()
    return { x, y, z }
  }
  return { x: 0, y: 0, z: 0 }
}

/** After a step: a moving body's pose becomes its entity's (a sleeping dynamic body has not moved). */
export function syncBodyPose(record: BodyRecord): void {
  if (record.kind === 'fixed' || (record.kind === 'dynamic' && record.body.isSleeping())) return
  const t = record.body.translation()
  record.entity.position.set(t.x, t.y, t.z)
  if (record.kind === 'kinematic') return
  const q = record.body.rotation()
  record.entity.node.quaternion.set(q.x, q.y, q.z, q.w)
}
