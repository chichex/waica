import type { ModelGeometry } from '../assets/model-geometry.js'
import type { Collider, ColliderShape } from '../components/collider.js'
import { RIGID_BODY_TYPES, RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import { modelShapeDesc, type PlacedShape } from './model-shape.js'
import type { RapierBody, RapierBodyDesc, RapierCollider, RapierColliderDesc, RapierModule, RapierWorld } from './rapier-module.js'

/** Rapier's three body types, as the Runtime Snapshot names them. */
export type BodyKind = 'fixed' | 'dynamic' | 'kinematic'

/** What a body is built from: the entity and the Collider and RigidBody components it has. */
export interface BodyParts {
  readonly entity: Entity
  readonly collider: Collider
  readonly rigid: RigidBody | null
  /** The triangles of the Model beside it, for a Collider that takes its shape from them; null for any other. */
  readonly geometry: ModelGeometry | null
}

/** One entity's body in the world: its components and the Rapier handles built from them. */
export interface BodyRecord {
  readonly entity: Entity
  readonly collider: Collider
  readonly rigid: RigidBody | null
  readonly kind: BodyKind
  /** Whether the Rapier collider was built as a sensor; frozen here because `Collider.sensor` is a plain field a script may flip later. */
  readonly sensor: boolean
  /** The `Collider.shape` it was built with; frozen for the same reason. */
  readonly form: ColliderShape
  /** What Rapier built it from, to build it again just as it was (`copyBody`). */
  readonly descs: { readonly body: RapierBodyDesc; readonly collider: RapierColliderDesc }
  readonly body: RapierBody
  readonly shape: RapierCollider
  /** Whether a kinematic body stands on something after the last step; written by the character controller. */
  grounded: boolean
  /**
   * Whether something facing up held a kinematic body after the last step: its
   * ground, or an edge or slope too steep to stand on. The next step snaps it
   * down from there (issue #336). Null before its first step and after a
   * teleport, when the next step looks first. Written by the character controller.
   */
  footing: boolean | null
  /** A kinematic body's vertical velocity (units per second), integrated by the character controller. */
  vy: number
  /** A kinematic body's movement over the last step, per second. */
  velocity: { x: number; y: number; z: number }
  /** What a kinematic body moves on x and z on the next step on top of its desired velocity (issue #207: root motion); the step clears it. */
  displacement: { x: number; z: number }
}

/** The dimensions a collider needs are positive finite numbers (Rapier does not defend itself against anything else). */
function positive(...values: number[]): boolean {
  return values.every((value) => Number.isFinite(value) && value > 0)
}

const isVec3 = (value: unknown): value is [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)

const isSize = (value: unknown): boolean => isVec3(value) && positive(...value)

function shapeProblem(collider: Collider): string | null {
  switch (collider.shape) {
    case 'box':
      return isSize(collider.size) ? null : 'a box needs a size of three positive numbers'
    case 'sphere':
      return positive(collider.radius) ? null : 'a sphere needs a positive radius'
    case 'capsule':
    case 'cylinder':
      return positive(collider.radius, collider.height) ? null : `a ${collider.shape} needs a positive radius and height`
    case 'mesh':
    case 'hull':
      // No size of its own: `modelShapeSource` says what is wrong with its Model.
      return null
    default:
      return `unknown shape "${String(collider.shape)}"`
  }
}

const isUnitInterval = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1

/** Why this collider cannot become a Rapier shape, or null when it can. */
export function colliderProblem(collider: Collider): string | null {
  if (!isVec3(collider.offset)) return 'the offset needs three finite numbers'
  if (!isUnitInterval(collider.friction) || !isUnitInterval(collider.restitution)) return 'friction and restitution need numbers from 0 to 1'
  const problem = shapeProblem(collider)
  if (problem !== null) return problem
  // A shorter capsule would silently become a sphere of diameter 2 * radius, taller than the height declared.
  if (collider.shape === 'capsule' && collider.height < 2 * collider.radius) return 'a capsule needs a height of at least twice its radius'
  return null
}

const MIN_MASS = RigidBody.params.mass.min

/** Why this RigidBody cannot become a Rapier body, or null when it can (the mirror of `colliderProblem`). */
export function rigidBodyProblem(rigid: RigidBody): string | null {
  if (!RIGID_BODY_TYPES.includes(rigid.type)) return `type must be ${RIGID_BODY_TYPES.join(' or ')}; got ${JSON.stringify(rigid.type)}`
  if (!Number.isFinite(rigid.mass) || rigid.mass < MIN_MASS) return `mass must be at least ${MIN_MASS}`
  if (!Number.isFinite(rigid.gravityScale)) return 'gravityScale must be a finite number'
  for (const [name, value] of [['linearDamping', rigid.linearDamping], ['angularDamping', rigid.angularDamping]] as const) {
    if (!Number.isFinite(value) || value < 0) return `${name} must be at least 0`
  }
  if (!isVec3(rigid.velocity)) return 'velocity must be three finite numbers'
  return null
}

/**
 * The Rapier shape of a collider with sizes of its own at the entity's current
 * scale (inference 9, issue #159): a box's size and a capsule's or cylinder's
 * height scale per axis, a sphere's radius by the largest axis, a capsule's or
 * cylinder's radius by the larger of x and z. A capsule's `height` is end to
 * end, so its straight part is the rest.
 */
function sizedDesc(R: RapierModule, collider: Collider, scale: { x: number; y: number; z: number }): RapierColliderDesc {
  const [sx, sy, sz] = [Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)]
  const { shape } = collider
  switch (shape) {
    case 'mesh':
    case 'hull':
      throw new TypeError(`a ${shape} is built from its Model`)
    case 'cylinder':
      return R.ColliderDesc.cylinder((collider.height * sy) / 2, collider.radius * Math.max(sx, sz))
    case 'sphere':
      return R.ColliderDesc.ball(collider.radius * Math.max(sx, sy, sz))
    case 'capsule': {
      const radius = collider.radius * Math.max(sx, sz)
      return R.ColliderDesc.capsule(Math.max(0, (collider.height * sy) / 2 - radius), radius)
    }
    case 'box': {
      const [x, y, z] = collider.size
      return R.ColliderDesc.cuboid((x * sx) / 2, (y * sy) / 2, (z * sz) / 2)
    }
  }
}

/** The Rapier shape of a body's collider: from the triangles of its Model, or from its own sizes, centred on its offset. */
function placedShape(R: RapierModule, { entity, collider, geometry }: BodyParts): PlacedShape {
  const { shape } = collider
  if (geometry && (shape === 'mesh' || shape === 'hull')) return modelShapeDesc(R, { shape, geometry }, entity.scale)
  return { desc: sizedDesc(R, collider, entity.scale), centre: { x: 0, y: 0, z: 0 } }
}

/**
 * Puts a collider on a body, or takes the body away with the error when Rapier
 * cannot make its shape. Rapier does make a hull of points that all lie on a
 * plane, with no volume to give it an inertia: that one is an error too.
 */
function colliderOn(world: RapierWorld, body: RapierBody, { desc, isHull }: { desc: RapierColliderDesc; isHull: boolean }): RapierCollider {
  try {
    const collider = world.createCollider(desc, body)
    if (isHull && !(collider.volume() > 0)) throw new RangeError('a hull needs some volume')
    return collider
  } catch (error: unknown) {
    world.removeRigidBody(body)
    throw error
  }
}

export function bodyKind(rigid: RigidBody | null): BodyKind {
  if (!rigid) return 'fixed'
  return rigid.type === 'kinematic' ? 'kinematic' : 'dynamic'
}

function bodyDesc(R: RapierModule, entity: Entity, rigid: RigidBody | null) {
  const kind = bodyKind(rigid)
  const desc =
    kind === 'dynamic' ? R.RigidBodyDesc.dynamic() : kind === 'kinematic' ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.fixed()
  const { x, y, z } = entity.position
  const q = entity.node.quaternion
  desc.setTranslation(x, y, z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
  if (kind === 'dynamic' && rigid) {
    const [vx, vy, vz] = rigid.velocity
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
 * Builds the entity's body and collider from its components and puts them in
 * the world. Static bodies are created once and never follow the entity; a
 * dynamic body is Rapier's from here on. The caller has checked the parts
 * with `colliderProblem` and `rigidBodyProblem`. Throws, leaving nothing in
 * the world, for a Model whose triangles Rapier cannot make a shape of.
 */
export function createBody(R: RapierModule, world: RapierWorld, parts: BodyParts): BodyRecord {
  const { entity, collider, rigid } = parts
  const scale = entity.scale
  const { desc, centre } = placedShape(R, parts)
  const descs = { body: bodyDesc(R, entity, rigid), collider: desc }
  const body = world.createRigidBody(descs.body)
  const [ox, oy, oz] = collider.offset
  desc
    .setTranslation(ox * scale.x + centre.x, oy * scale.y + centre.y, oz * scale.z + centre.z)
    .setSensor(collider.sensor)
    .setFriction(collider.friction)
    .setRestitution(collider.restitution)
    .setActiveCollisionTypes(activeCollisionTypes(R, collider.sensor))
  if (rigid) desc.setMass(rigid.mass)
  const shape = colliderOn(world, body, { desc, isHull: collider.shape === 'hull' })
  return {
    entity,
    collider,
    rigid,
    kind: bodyKind(rigid),
    sensor: collider.sensor,
    form: collider.shape,
    descs,
    body,
    shape,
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
  const shape = world.createCollider(record.descs.collider, body)
  if (record.kind === 'dynamic') body.setLinvel(record.body.linvel(), true)
  return { ...record, body, shape }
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
