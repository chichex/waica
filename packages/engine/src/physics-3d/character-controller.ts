import type { RigidBody } from '../components/rigid-body.js'
import { SIMULATION_STEP } from '../fixed-step.js'
import type { BodyRecord } from './body-sync.js'
import type { RapierCharacterController, RapierCollider, RapierModule, RapierWorld } from './rapier-module.js'

interface Translation {
  x: number
  y: number
  z: number
}

/** What holds a body up where a move leaves it. */
interface Footing {
  /** How far above it the body is; negative when sunk into it. */
  gap: number
  /** Whether it is ground the body may stand on: within `maxSlope` of up. */
  ground: boolean
}

/** The gap Rapier's controller keeps between the character and what it touches. */
const SKIN = 0.01
/**
 * How far above its ground a body rests: twice the skin. At the skin itself,
 * the controller's casts along a large floor start within the distance they
 * keep from it and hit the floor they slide over, nudging the body up and now
 * and then stepping it onto a step that is not there (issue #336).
 */
const REST_GAP = SKIN * 2
/** The narrowest ledge an autostep may land on. */
const MIN_STEP_WIDTH = 0.2
/** How far above the ground a body still stands on it: past the skin, with room for a slope's slant. */
const GROUND_PROBE = SKIN * 4
/** How far above a surface facing up a body still has footing on it, so its next step snaps it down: Rapier's own reach (its skin and 0.05). */
const FOOTING_REACH = SKIN + 0.05
/**
 * How far above where a body moved the probe for its ground starts: ground it
 * is sunk into no deeper than this (a spawn or a teleport a little inside its
 * floor) still holds it up, and lifts it back out. A cast that starts inside
 * what it meets misreads it (issue #336), so the probe starts clear of the
 * ground; ground the body sank deeper into is read with rays (`sunkInto`).
 */
const PROBE_LIFT = 0.25
/** A desired move shorter than this is none: Rapier's controller treats it so. */
const NO_MOVE = 1e-5
/** The least upward lean of a surface's normal that faces up (about 89.94° from up): Rapier's own test for a contact that holds a character. */
const FACING_UP = 1e-3
/** Farther than any collider reaches from its centre: how far a ray from inside one may go to leave it. */
const FAR = 1e4
const DOWN = { x: 0, y: -1, z: 0 }
const UP = { x: 0, y: 1, z: 0 }
const STILL: Readonly<Translation> = { x: 0, y: 0, z: 0 }

const DEGREES = Math.PI / 180

/** What holds a body up, `gap` above a surface whose normal leans `normalY` toward up: nothing when the surface does not face up. */
function footingOn(gap: number, normalY: number, rigid: RigidBody): Footing | null {
  if (normalY < FACING_UP) return null
  return { gap, ground: normalY >= Math.cos(rigid.maxSlope * DEGREES) }
}

/**
 * Whether a body stands on its footing: ground within `GROUND_PROBE` of it.
 * A body rising from a jump does not, however slow the jump and near the
 * ground it still is.
 */
function standsOn(footing: Footing | null, rising: boolean): boolean {
  return !rising && footing !== null && footing.ground && footing.gap <= GROUND_PROBE
}

/**
 * The footing of a body that snaps, after resting it `REST_GAP` above what
 * holds it up: down by as much as `snapDistance` (a step or a slope down, or
 * an edge the body walks off, which it hugs as Rapier's snap to the ground
 * did) or up out of ground it sank into. Adjusts `moved.y`.
 */
function restedOn(footing: Footing | null, moved: Translation, snapDistance: number): Footing | null {
  if (footing === null || footing.gap - REST_GAP > snapDistance) return footing
  moved.y += REST_GAP - footing.gap
  return { gap: REST_GAP, ground: footing.ground }
}

/** The controller profile a RigidBody asks for, so the WASM calls that set it are skipped while it repeats. */
type Profile = `${number}/${number}`

const profileOf = (rigid: RigidBody): Profile => `${rigid.stepHeight}/${rigid.maxSlope}`

/**
 * Moves the kinematic bodies of a world through Rapier's character controller
 * (ADR 0028): one controller per world, tuned for each body from its
 * RigidBody before it moves. The controller applies no gravity, so the engine
 * integrates each body's vertical velocity here (inference 19, issue #159).
 * The engine also finds each body's ground and snaps it there (ADR 0057):
 * Rapier's own snap, and its depenetration of a body that asks for no move,
 * misread a large box under a capsule and sank it (issue #336).
 */
export class CharacterMotion {
  private controller: RapierCharacterController | null = null
  private profile: Profile | null = null

  constructor(
    private readonly R: RapierModule,
    private readonly world: RapierWorld,
  ) {}

  /**
   * Puts every kinematic body where game code moved its entity since the last
   * step (a teleport), before any of them moves: the controller reads the
   * colliders' poses, which Rapier updates only inside a step, so they are
   * propagated here, and a teleported body starts over (no fall speed, not
   * grounded).
   */
  follow(records: Iterable<BodyRecord>): void {
    let teleported = false
    for (const record of records) {
      if (record.kind !== 'kinematic' || !this.followEntity(record)) continue
      teleported = true
      record.vy = 0
      record.grounded = false
      record.footing = null
    }
    if (teleported) this.world.propagateModifiedBodyPositionsToColliders()
  }

  /**
   * Moves one kinematic body for this Simulation Step by its desired velocity,
   * the displacement asked for since the last step (issue #207) and its own
   * vertical velocity, then onto its ground; Rapier applies the new position
   * at `world.step()`.
   */
  move(record: BodyRecord): void {
    const { rigid, body } = record
    if (!rigid) return
    // A body standing on the ground feels no gravity: pulling it into the floor every step makes it sink.
    if (!(record.grounded && record.vy <= 0)) record.vy += this.world.gravity.y * rigid.gravityScale * SIMULATION_STEP
    const { displacement } = record
    const desired = {
      x: rigid.desiredVelocity.x * SIMULATION_STEP + displacement.x,
      y: record.vy * SIMULATION_STEP,
      z: rigid.desiredVelocity.z * SIMULATION_STEP + displacement.z,
    }
    record.displacement = { x: 0, z: 0 }
    const rising = desired.y > 0
    const hadFooting = record.footing ?? this.hasFooting(record.shape, STILL, rigid)
    const moved = this.swept(record, rigid, desired)
    const under = this.footingUnder(record.shape, moved, rigid)
    // It snaps when it had footing as the step began and does not rise.
    const footing = hadFooting && !rising ? restedOn(under, moved, rigid.snapDistance) : under
    const at = body.translation()
    body.setNextKinematicTranslation({ x: at.x + moved.x, y: at.y + moved.y, z: at.z + moved.z })
    record.footing = footing !== null && footing.gap <= FOOTING_REACH
    record.grounded = standsOn(footing, rising)
    record.velocity = { x: moved.x / SIMULATION_STEP, y: moved.y / SIMULATION_STEP, z: moved.z / SIMULATION_STEP }
    this.settleVertical(record, desired.y, moved.y)
  }

  /** Releases the controller; the world is freed right after. */
  free(): void {
    if (this.controller) this.world.removeCharacterController(this.controller)
    this.controller = null
    this.profile = null
  }

  /**
   * The move Rapier's controller allows toward `desired`: walls, steps and
   * slopes. A body that asks for no move does not ask the controller: with no
   * move it pushes the body out of whatever it overlaps, and beside a large
   * box it reads overlap where there is a hair of gap and pushes it a quarter
   * of its height into the floor (issue #336).
   */
  private swept(record: BodyRecord, rigid: RigidBody, desired: Translation): Translation {
    if (Math.hypot(desired.x, desired.y, desired.z) <= NO_MOVE) return { x: 0, y: 0, z: 0 }
    const controller = this.tuned(rigid)
    controller.computeColliderMovement(record.shape, desired, this.R.QueryFilterFlags.EXCLUDE_SENSORS)
    const { x, y, z } = controller.computedMovement()
    return { x, y, z }
  }

  /** Whether something facing up is within `FOOTING_REACH` under the body where `moved` leaves it. */
  private hasFooting(shape: RapierCollider, moved: Readonly<Translation>, rigid: RigidBody): boolean {
    const footing = this.footingUnder(shape, moved, rigid)
    return footing !== null && footing.gap <= FOOTING_REACH
  }

  /**
   * The surface facing up under the body where `moved` leaves it, or null when
   * none is within reach: the body's own collider cast straight down from
   * `PROBE_LIFT` above, as far as it may snap. When that cast finds nothing,
   * or its lifted collider starts inside something, the body may have sunk
   * into its ground deeper than the lift (`sunkInto`). When it has not, what
   * the lifted collider starts inside is above the body (a low ceiling), and
   * the cast starts where the body is instead. Ground is a surface within
   * `maxSlope` of up, so on a steeper slope gravity keeps pulling the body
   * down it.
   */
  private footingUnder(shape: RapierCollider, moved: Readonly<Translation>, rigid: RigidBody): Footing | null {
    const at = shape.translation()
    const next = { x: at.x + moved.x, y: at.y + moved.y, z: at.z + moved.z }
    const reach = Math.max(FOOTING_REACH, rigid.snapDistance + REST_GAP)
    const lifted = this.castDown(shape, { ...next, y: next.y + PROBE_LIFT }, PROBE_LIFT + reach)
    // A hit at the very start is the lifted collider overlapping something, which a cast misreads (issue #336).
    if (lifted !== null && lifted.time_of_impact > SKIN) return footingOn(lifted.time_of_impact - PROBE_LIFT, lifted.normal1.y, rigid)
    const sunk = this.sunkInto(shape, next, rigid)
    if (sunk !== null || lifted === null) return sunk
    const unlifted = this.castDown(shape, next, reach)
    return unlifted && footingOn(unlifted.time_of_impact, unlifted.normal1.y, rigid)
  }

  /**
   * The ground a body at `next` sank into (a spawn or a teleport put it
   * there), or null when its bottom is above what lies under its centre: read
   * with rays along the vertical through its centre, which read a large box
   * right where a cast that starts inside it misses it or hits it wrong. Down
   * from the centre to the ground's top or, from a centre inside the ground,
   * up to where it leaves it, in both cases no farther than the body reaches
   * below its centre. A box the body overlaps from the side is not under its
   * centre, so the body is not lifted onto it (review of PR #369).
   */
  private sunkInto(shape: RapierCollider, next: Translation, rigid: RigidBody): Footing | null {
    // From inside its own collider, a ray down leaves it at its bottom.
    const below = shape.castRay(new this.R.Ray(shape.translation(), DOWN), FAR, false)
    const flags = this.R.QueryFilterFlags.EXCLUDE_SENSORS
    const down = this.world.castRayAndGetNormal(new this.R.Ray(next, DOWN), below, true, flags, undefined, shape)
    if (down === null) return null
    if (down.timeOfImpact > 0) return footingOn(down.timeOfImpact - below, down.normal.y, rigid)
    // The centre is inside the ground. A ray leaving a solid has the normal of the face it leaves by, turned inward.
    const up = this.world.castRayAndGetNormal(new this.R.Ray(next, UP), below, false, flags, undefined, shape)
    return up && footingOn(-(below + up.timeOfImpact), -up.normal.y, rigid)
  }

  /**
   * The first solid the collider meets cast straight down from `from`, at most
   * `reach` below. The cast keeps no distance to what it hits, unlike the
   * controller's own casts and snap: a cast that keeps a distance from a large
   * box it is already within that distance of misses it, or hits it far lower
   * (issue #336).
   */
  private castDown(shape: RapierCollider, from: Translation, reach: number) {
    const flags = this.R.QueryFilterFlags.EXCLUDE_SENSORS
    return this.world.castShape(from, shape.rotation(), DOWN, shape.shape, 0, reach, true, flags, undefined, shape)
  }

  /** The entity is where the body put it, unless game code moved it since: then the body goes there (a teleport). */
  private followEntity({ entity, body }: BodyRecord): boolean {
    const at = body.translation()
    const { x, y, z } = entity.position
    if (x === at.x && y === at.y && z === at.z) return false
    body.setTranslation({ x, y, z }, true)
    return true
  }

  /** After the move: standing ends a fall, and a ceiling ends a rise. */
  private settleVertical(record: BodyRecord, wanted: number, got: number): void {
    if (record.grounded && record.vy <= 0) record.vy = 0
    else if (record.vy > 0 && got < wanted / 2) record.vy = 0
  }

  private tuned(rigid: RigidBody): RapierCharacterController {
    const controller = (this.controller ??= this.created())
    const profile = profileOf(rigid)
    if (profile === this.profile) return controller
    this.profile = profile
    if (rigid.stepHeight > 0) controller.enableAutostep(rigid.stepHeight, MIN_STEP_WIDTH, true)
    else controller.disableAutostep()
    controller.setMaxSlopeClimbAngle(rigid.maxSlope * DEGREES)
    return controller
  }

  private created(): RapierCharacterController {
    const controller = this.world.createCharacterController(SKIN)
    controller.setUp({ x: 0, y: 1, z: 0 })
    controller.setApplyImpulsesToDynamicBodies(true)
    // The engine snaps each body to its ground itself (`rested`).
    controller.disableSnapToGround()
    return controller
  }
}
