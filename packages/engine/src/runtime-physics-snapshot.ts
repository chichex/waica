import { Collider, type ColliderShape } from './components/collider.js'
import { RigidBody } from './components/rigid-body.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { bodyKind, bodyVelocity, type BodyKind, type BodyRecord } from './physics-3d/body-sync.js'
import type { PhysicsState } from './physics-3d/physics-host.js'
import type { PhysicsWorld } from './physics-3d/physics-world.js'
import type { ProjectionIssue } from './runtime-inspection.js'
import type { Vec3Json } from './scene-camera-3d.js'

/** One live body of a 3D scene (issue #159 CA-17): its entity's name and snapshot id, its Rapier type, velocity and whether it stands on something. */
export interface RuntimeSnapshotBody {
  entity: string
  id: string
  type: BodyKind
  velocity: Vec3Json
  grounded: boolean
  /** The mounted hinge's signed angle in degrees, relative to its initial pose. */
  hingeAngle?: number
  /** The Collider's shape when it is a cylinder, a mesh or a hull (issue #466); the first three shapes are not named. */
  shape?: ColliderShape
  /** Its extra shapes, in the order of the Collider's `shapes` (ADR 0072); absent for a body of a single shape. */
  shapes?: ColliderShape[]
  /** Why a Collider that takes its Model's shape has no body, such as a file still loading; absent once it has one. */
  noBody?: string
}

/** The shapes a snapshot already showed without naming them. */
const UNNAMED_SHAPES: readonly ColliderShape[] = ['box', 'sphere', 'capsule']

/**
 * `game.physics` of a 3D scene (issue #159 CA-17), beside `lighting`: the
 * world's state (`loading` until the Rapier module arrives), its gravity and
 * every body in spawn order, rounded to 1e-6, with the Colliders that take
 * their Model's shape and have no body among them. Never filtered by entity
 * or component filters; a 2D scene's snapshot has no `physics` key.
 */
export interface RuntimeSnapshotPhysics {
  state: PhysicsState
  gravity: Vec3Json
  bodies: RuntimeSnapshotBody[]
}

const rounded = (value: number): number => Math.round(value * 1e6) / 1e6 || 0

const roundedVector = (x: number, y: number, z: number): Vec3Json => [rounded(x), rounded(y), rounded(z)]

function liveBody(record: BodyRecord, id: string, hingeAngle?: number): RuntimeSnapshotBody {
  const { x, y, z } = bodyVelocity(record)
  const [own, ...extras] = record.forms
  return {
    entity: record.entity.name,
    id,
    type: record.kind,
    velocity: roundedVector(x, y, z),
    grounded: record.grounded,
    ...(hingeAngle === undefined ? {} : { hingeAngle: rounded(hingeAngle) }),
    ...(UNNAMED_SHAPES.includes(own) ? {} : { shape: own }),
    ...(extras.length > 0 ? { shapes: extras } : {}),
  }
}

/** The entity's body, or the one its Collider is missing and why; none for an entity with neither. Reads the world and builds nothing. */
function bodyOf(world: PhysicsWorld, entity: Entity, idFor: (entity: Entity) => string): RuntimeSnapshotBody[] {
  const record = world.recordOf(entity)
  if (record) return [liveBody(record, idFor(entity), world.hingeStateOf(entity)?.[0])]
  const gap = world.gapOf(entity)
  if (!gap) return []
  const missing = { type: bodyKind(entity.get(RigidBody) ?? null), shape: entity.get(Collider)?.shape, noBody: gap.reason }
  return [{ entity: entity.name, id: idFor(entity), velocity: [0, 0, 0], grounded: false, ...missing }]
}

/** The `physics` section of a 3D scene's snapshot, as the spread that adds it; nothing in a 2D scene. */
export function physicsSection(game: Game, idFor: (entity: Entity) => string): { physics?: RuntimeSnapshotPhysics } {
  if (game.space !== '3d') return {}
  const world = game.physics.world
  const [gx, gy, gz] = game.physics.sceneGravity
  const bodies = world ? game.entities.flatMap((entity) => bodyOf(world, entity, idFor)) : []
  return { physics: { state: game.physics.state, gravity: roundedVector(gx, gy, gz), bodies } }
}

/** What capping the bodies needs from a snapshot: its physics section and its projection issues. */
interface BodiesCappable {
  physics?: RuntimeSnapshotPhysics
  projectionIssues: ProjectionIssue[]
}

/**
 * The global cap's stage for bodies, beside the lights' (`capLights`): drops
 * bodies from the end until the snapshot fits, recording how many went with a
 * `truncated` marker at `physics.bodies[n]`.
 */
export function capBodies<T extends BodiesCappable>(snapshot: T, fits: (candidate: T) => boolean): T {
  const physics = snapshot.physics
  if (!physics || fits(snapshot)) return snapshot
  let capped = snapshot
  const retained = [...physics.bodies]
  while (retained.length > 0) {
    retained.pop()
    const omitted = physics.bodies.length - retained.length
    capped = {
      ...snapshot,
      physics: { ...physics, bodies: [...retained] },
      projectionIssues: [...snapshot.projectionIssues, { path: `physics.bodies[${retained.length}]`, marker: 'truncated', omitted }],
    }
    if (fits(capped)) return capped
  }
  return capped
}
