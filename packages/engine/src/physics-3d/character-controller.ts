import type { RigidBody } from '../components/rigid-body.js'
import { SIMULATION_STEP } from '../fixed-step.js'
import type { BodyRecord } from './body-sync.js'
import { CharacterOverlap, isMesh, reachAlong, type Character } from './character-overlap.js'
import type { PassingBodies } from './passes-through.js'
import type { RapierBody, RapierCharacterController, RapierCollider, RapierModule, RapierWorld } from './rapier-module.js'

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
  /** Whose surface it is. */
  solid: RapierCollider
}

/** A solid whose top is under a body's centre, and how far the body is above it; negative when sunk into it. */
type Ground = Pick<Footing, 'gap' | 'solid'>

/** Where a move leaves a body, and what holds it up there. */
interface Landing {
  moved: Translation
  footing: Footing | null
}

/** The gap Rapier's controller keeps between the character and what it touches. */
const SKIN = 0.01
/**
 * How far above its ground a body rests: twice the skin. At the skin itself,
 * the controller's casts along a large floor start within the distance they
 * keep from it and hit the floor they slide over, nudging the body up and now
 * and then stepping it onto a step that is not there (issue #336).
 */
export const REST_GAP = SKIN * 2
/** The narrowest ledge an autostep may land on. */
const MIN_STEP_WIDTH = 0.2
/** How far above the ground a body still stands on it: past the skin, with room for a slope's slant. */
export const GROUND_PROBE = SKIN * 4
/** How far above a surface facing up a body still has footing on it, so its next step snaps it down: Rapier's own reach (its skin and 0.05). */
export const FOOTING_REACH = SKIN + 0.05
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
const DOWN = { x: 0, y: -1, z: 0 }
const UP = { x: 0, y: 1, z: 0 }
const STILL: Readonly<Translation> = { x: 0, y: 0, z: 0 }

const DEGREES = Math.PI / 180

const isCharacter = (record: BodyRecord): record is Character => record.rigid !== null

/** The body a collider is on, which its own rays and casts leave out whole: its extra shapes hold up and stop nothing of it (ADR 0072). */
const bodyOf = (shape: RapierCollider): RapierBody | undefined => shape.parent() ?? undefined

/** What holds a body up, `gap` above a surface whose normal leans `normalY` toward up: nothing when the surface does not face up. */
function footingOn({ gap, normalY, solid }: Omit<Footing, 'ground'> & { normalY: number }, rigid: RigidBody): Footing | null {
  if (normalY < FACING_UP) return null
  return { gap, ground: normalY >= Math.cos(rigid.maxSlope * DEGREES), solid }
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
  return { ...footing, gap: REST_GAP }
}

/** The controller profile a RigidBody asks for, so the WASM calls that set it are skipped while it repeats. */
type Profile = `${number}/${number}`

function rememberGround(record: BodyRecord, footing: Footing | null, rising: boolean): void {
  record.grounded = standsOn(footing, rising)
  record.groundShape = record.grounded ? footing?.solid.handle : undefined
}

const profileOf = (rigid: RigidBody): Profile => `${rigid.stepHeight}/${rigid.maxSlope}`

/**
 * Moves the kinematic bodies of a world through Rapier's character controller
 * (ADR 0028): one controller per world, tuned for each body from its
 * RigidBody before it moves. The controller applies no gravity, so the engine
 * integrates each body's vertical velocity here (inference 19, issue #159).
 * The engine also finds each body's ground and snaps it there (ADR 0057):
 * Rapier's own snap, and its depenetration of a body that asks for no move,
 * misread a large box under a capsule and sank it (issue #336). A body that
 * asks for no walk and is inside a wall gets out of it here too (ADR 0069). A
 * body of several shapes does all of this with its Collider's own (ADR 0072).
 */
export class CharacterMotion {
  private controller: RapierCharacterController | null = null
  private profile: Profile | null = null
  private readonly overlap: CharacterOverlap
  private platforms: readonly RapierCollider[] = []

  constructor(
    private readonly R: RapierModule,
    private readonly world: RapierWorld,
    /** Which solids each body goes through (ADR 0097): every query here leaves those out. */
    private readonly passing: PassingBodies,
  ) {
    this.overlap = new CharacterOverlap(R, world, passing)
  }

  /** The platforms at their accepted poses, including those waiting at a point. */
  setPlatforms(platforms: readonly RapierCollider[]): void {
    this.platforms = platforms
  }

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
      if (record.kind !== 'kinematic' || record.platform || !this.followEntity(record)) continue
      teleported = true
      record.vy = 0
      record.grounded = false
      record.footing = null
      record.groundShape = undefined
    }
    if (teleported) this.world.propagateModifiedBodyPositionsToColliders()
  }

  /**
   * Moves one kinematic body for this Simulation Step by its desired velocity,
   * the displacement asked for since the last step (issue #207) and its own
   * vertical velocity, then onto its ground, or out of the wall it stands
   * still in; Rapier applies the new position at `world.step()`.
   */
  move(record: BodyRecord): void {
    if (!isCharacter(record)) return
    const { body } = record
    const desired = this.asked(record)
    const rising = desired.y > 0
    // It snaps when it had footing as the step began and does not rise.
    const snaps = (record.footing ?? this.hasFooting(record.shape, STILL, record.rigid)) && !rising
    const landing = this.landed(record, this.swept(record, desired), snaps)
    const idle = !rising && Math.hypot(desired.x, desired.z) <= NO_MOVE
    const freed = idle ? this.freed(record, landing, snaps) : null
    const { moved, footing } = freed ?? landing
    const at = body.translation()
    body.setNextKinematicTranslation({ x: at.x + moved.x, y: at.y + moved.y, z: at.z + moved.z })
    record.footing = footing !== null && footing.gap <= FOOTING_REACH
    rememberGround(record, footing, rising)
    // The way out of a wall is a correction, not a walk: nothing that reads the velocity sees it.
    const walked = freed ? STILL : moved
    record.velocity = { x: walked.x / SIMULATION_STEP, y: moved.y / SIMULATION_STEP, z: walked.z / SIMULATION_STEP }
    if (freed) record.vy = 0
    else this.settleVertical(record, desired.y, moved.y)
  }

  /** Read the same support the controller would see at a hypothetical body position. */
  navigationFooting(record: BodyRecord, at: Translation): { shape: number; gap: number; ground: boolean } | null {
    if (!isCharacter(record)) return null
    const pose = record.body.translation()
    const footing = this.footingUnder(record.shape, { x: at.x - pose.x, y: at.y - pose.y, z: at.z - pose.z }, record.rigid)
    return footing && { shape: footing.solid.handle, gap: footing.gap, ground: footing.ground }
  }

  /** Seats a newly restored walking shape on support below the ragdoll's root, not on a roof above it. */
  standBelow(record: BodyRecord, rootY: number): void {
    if (!isCharacter(record)) return
    const { rigid, shape, body, entity } = record
    const at = shape.translation()
    const below = reachAlong(this.R, shape, DOWN)
    const from = { x: at.x, y: rootY + SKIN, z: at.z }
    const reach = Math.max(FOOTING_REACH, from.y - (at.y - below) + rigid.snapDistance)
    const flags = this.R.QueryFilterFlags.EXCLUDE_SENSORS
    const ray = this.world.castRayAndGetNormal(new this.R.Ray(from, DOWN), reach, true, flags, undefined, undefined, body, this.passing.stops(shape))
    if (!ray || ray.timeOfImpact <= 0) return
    const floor = footingOn({ gap: ray.timeOfImpact, normalY: ray.normal.y, solid: ray.collider }, rigid)
    if (!floor?.ground) return
    const upright = { ...from, y: from.y + below }
    const cast = this.castDown(shape, upright, ray.timeOfImpact + REST_GAP)
    const support = cast && footingOn({ gap: cast.time_of_impact, normalY: cast.normal1.y, solid: cast.collider }, rigid)
    // Use the earliest walkable support across the shape, not just under its centre.
    // A hit at zero can be an overhang already overlapping the lifted shape.
    const drop = support?.ground && support.gap > 0 ? support.gap : floor.gap
    const next = body.translation()
    next.y += upright.y - drop + REST_GAP - at.y
    body.setTranslation(next, true)
    body.setNextKinematicTranslation(next)
    entity.position.set(next.x, next.y, next.z)
    record.grounded = true
    record.footing = true
  }

  /** Releases the controller; the world is freed right after. */
  free(): void {
    if (this.controller) this.world.removeCharacterController(this.controller)
    this.controller = null
    this.profile = null
  }

  /** The move the body asks for this step, once gravity has changed its vertical velocity; the displacement in it is used up. */
  private asked(record: Character): Translation {
    const { rigid, displacement } = record
    // A body standing on the ground feels no gravity: pulling it into the floor every step makes it sink.
    if (!(record.grounded && record.vy <= 0)) record.vy += this.world.gravity.y * rigid.gravityScale * SIMULATION_STEP
    record.displacement = { x: 0, z: 0 }
    return {
      x: rigid.desiredVelocity.x * SIMULATION_STEP + displacement.x,
      y: record.vy * SIMULATION_STEP,
      z: rigid.desiredVelocity.z * SIMULATION_STEP + displacement.z,
    }
  }

  /** Where the body ends a step whose move left it at `moved`: on its ground when it `snaps`. */
  private landed({ rigid, shape }: Character, moved: Translation, snaps: boolean): Landing {
    const under = this.groundAt(shape, moved, rigid)
    return { moved, footing: snaps ? restedOn(under, moved, rigid.snapDistance) : under }
  }

  /**
   * Where a body that asks for no walk goes instead of `landing` when it is
   * inside a wall (ADR 0069), or null when it is in none: out of it by the
   * first way that leaves it in no wall, or nowhere, neither falling nor
   * snapping, when no way does. The walls are read from where the snap lifted
   * it out of its ground, unless what the snap climbs is itself a wall. A
   * sensor is never pushed, so it stays where it was put. A `mesh` may be the
   * floor as well as the wall (a level of a single glb): what it has under the
   * centre still is ground (ADR 0070).
   */
  private freed(record: Character, landing: Landing, snaps: boolean): Landing | null {
    if (record.sensor) return null
    const lifted = this.climbsWall(record, landing) ? 0 : Math.max(0, landing.moved.y)
    const overlap = this.overlap.read(record, { x: 0, y: lifted, z: 0 })
    if (overlap.walls.length === 0) return null
    const left = new Set(overlap.walls.map(({ solid }) => solid.handle))
    // From its resting height at least: closer to the floor, the controller's casts hit it.
    const grounds = this.groundsUnder(record).filter(({ solid }) => !left.has(solid.handle) || isMesh(this.R, solid))
    const y = Math.max(lifted, ...grounds.map(({ gap }) => REST_GAP - gap))
    for (const { x, z } of this.overlap.waysOut(overlap, SKIN)) {
      const moved = this.swept(record, { x, y, z }, left)
      if (this.overlap.read(record, moved).walls.length === 0) return this.landed(record, moved, snaps)
    }
    return { moved: { ...STILL }, footing: this.footingUnder(record.shape, STILL, record.rigid) }
  }

  /**
   * Whether the snap lifts the body onto a low wall instead of its ground: a
   * solid it gets out of sideways, whose top is more than a step above the
   * lowest ground under its centre. A floor laid in tiles has no lower ground
   * under a body sunk into it beside a joint.
   */
  private climbsWall(record: Character, { moved, footing }: Landing): boolean {
    if (footing === null || moved.y <= SKIN) return false
    const climb = moved.y - REST_GAP + Math.max(...this.groundsUnder(record).map(({ gap }) => gap))
    return climb > record.rigid.stepHeight + SKIN && this.overlap.isWall(record, footing.solid)
  }

  /**
   * What is under the centre of the body where it is now, no farther below its
   * feet than `FOOTING_REACH`: the top of each solid a ray down from the centre
   * enters. A solid the centre is inside of is not under it.
   */
  private groundsUnder({ shape }: Character): Ground[] {
    const below = reachAlong(this.R, shape, DOWN)
    const ray = new this.R.Ray(shape.translation(), DOWN)
    const grounds: Ground[] = []
    const collect = ({ collider, timeOfImpact }: { collider: RapierCollider; timeOfImpact: number }): boolean => {
      if (timeOfImpact > 0) grounds.push({ solid: collider, gap: timeOfImpact - below })
      return true
    }
    const flags = this.R.QueryFilterFlags.EXCLUDE_SENSORS
    this.world.intersectionsWithRay(ray, below + FOOTING_REACH, true, collect, flags, undefined, undefined, bodyOf(shape), this.passing.stops(shape))
    return grounds
  }

  /**
   * The move Rapier's controller allows toward `desired`: walls, steps and
   * slopes. A body that asks for no move does not ask the controller: with no
   * move it pushes the body out of whatever it overlaps, and beside a large
   * box it reads overlap where there is a hair of gap and pushes it a quarter
   * of its height into the floor (issue #336). `left` are the handles of the
   * walls it is getting out of, which do not stop it: the controller takes a
   * move along one it is inside of for a move into it now and then. That way
   * out may be refused, so it pushes no dynamic body.
   */
  private swept(record: Character, desired: Translation, left?: ReadonlySet<number>): Translation {
    if (Math.hypot(desired.x, desired.y, desired.z) <= NO_MOVE) return { x: 0, y: 0, z: 0 }
    const controller = this.tuned(record.rigid)
    const others = this.passing.stops(record.shape)
    const stops = left ? (solid: RapierCollider): boolean => !left.has(solid.handle) && (others?.(solid) ?? true) : others
    controller.setApplyImpulsesToDynamicBodies(left === undefined)
    controller.computeColliderMovement(record.shape, desired, this.R.QueryFilterFlags.EXCLUDE_SENSORS, undefined, stops)
    const { x, y, z } = controller.computedMovement()
    return { x, y, z }
  }

  /** Whether something facing up is within `FOOTING_REACH` under the body where `moved` leaves it. */
  private hasFooting(shape: RapierCollider, moved: Readonly<Translation>, rigid: RigidBody): boolean {
    const footing = this.groundAt(shape, moved, rigid)
    return footing !== null && footing.gap <= FOOTING_REACH
  }

  /** Read the translated decks directly: the broadphase may still describe their old bounds before Rapier integrates. */
  private groundAt(shape: RapierCollider, moved: Readonly<Translation>, rigid: RigidBody): Footing | null {
    const ground = this.footingUnder(shape, moved, rigid)
    if (this.platforms.length === 0) return ground
    const { x, y, z } = shape.translation()
    const ray = new this.R.Ray({ x: x + moved.x, y: y + moved.y, z: z + moved.z }, DOWN)
    const below = reachAlong(this.R, shape, DOWN)
    let closest = ground
    const stops = this.passing.stops(shape)
    for (const solid of stops ? this.platforms.filter(stops) : this.platforms) {
      const hit = solid.castRayAndGetNormal(ray, below + Math.max(FOOTING_REACH, rigid.snapDistance + REST_GAP), true)
      if (!hit || hit.timeOfImpact <= 0) continue
      const footing = footingOn({ gap: hit.timeOfImpact - below, normalY: hit.normal.y, solid }, rigid)
      if (footing && (!closest || footing.gap < closest.gap)) closest = footing
    }
    return closest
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
    if (lifted !== null && lifted.time_of_impact > SKIN) {
      return footingOn({ gap: lifted.time_of_impact - PROBE_LIFT, normalY: lifted.normal1.y, solid: lifted.collider }, rigid)
    }
    const sunk = this.sunkInto(shape, next, rigid)
    if (sunk !== null || lifted === null) return sunk
    const unlifted = this.castDown(shape, next, reach)
    return unlifted && footingOn({ gap: unlifted.time_of_impact, normalY: unlifted.normal1.y, solid: unlifted.collider }, rigid)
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
    const below = reachAlong(this.R, shape, DOWN)
    const flags = this.R.QueryFilterFlags.EXCLUDE_SENSORS
    const body = bodyOf(shape)
    const stops = this.passing.stops(shape)
    const down = this.world.castRayAndGetNormal(new this.R.Ray(next, DOWN), below, true, flags, undefined, undefined, body, stops)
    if (down === null) return null
    if (down.timeOfImpact > 0) return footingOn({ gap: down.timeOfImpact - below, normalY: down.normal.y, solid: down.collider }, rigid)
    // The centre is inside the ground. A ray leaving a solid has the normal of the face it leaves by, turned inward.
    const up = this.world.castRayAndGetNormal(new this.R.Ray(next, UP), below, false, flags, undefined, undefined, body, stops)
    return up && footingOn({ gap: -(below + up.timeOfImpact), normalY: -up.normal.y, solid: up.collider }, rigid)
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
    const stops = this.passing.stops(shape)
    return this.world.castShape(from, shape.rotation(), DOWN, shape.shape, 0, reach, true, flags, undefined, undefined, bodyOf(shape), stops)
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
    // The engine snaps each body to its ground itself (`rested`).
    controller.disableSnapToGround()
    return controller
  }
}
