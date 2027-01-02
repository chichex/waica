import type { Component } from '../component.js'
import type { Entity } from '../entity.js'
import { SIMULATION_STEP } from '../fixed-step.js'
import type { BodyRecord } from './body-sync.js'
import { REST_GAP } from './character-controller.js'
import { passesThrough } from './passes-through.js'
import {
  add, cast, dot, fitsRapier, length, minus, posed, restsOn, STILL, stoppedMove, SUPPORT_GAP, times, TOUCH, touchNormal,
  type Impact, type PlatformPosition, type PosedShape, type SweepMotion,
} from './platform-geometry.js'
import type { RapierWorld } from './rapier-module.js'

export type { PlatformPosition }

export interface PlatformStep {
  /** World positions visited in order, not just the end of the step. */
  readonly destinations: readonly PlatformPosition[]
  /** Commits path progress, including waiting, only if every leg is accepted. */
  commit(): void
}

interface PlatformMotion {
  prepare(at: PlatformPosition, dt: number): PlatformStep | null
  inspect: () => unknown
}

const motions = new WeakMap<Entity, { component: Component; motion: PlatformMotion }>()

/** Makes the entity's solid Collider a translating platform; its behavior supplies a path one step at a time. */
export function registerPlatformMotion(component: Component, motion: PlatformMotion): () => void {
  const { entity } = component
  const registration = { component, motion }
  motions.set(entity, registration)
  entity.game.physics.attach(entity)
  return () => {
    if (motions.get(entity) !== registration) return
    motions.delete(entity)
    if (entity.alive) entity.game.physics.attach(entity)
  }
}

export function platformMotionOf(entity: Entity): PlatformMotion | undefined {
  const registered = motions.get(entity)
  if (!registered) return undefined
  if (entity.components.includes(registered.component)) return registered.motion
  motions.delete(entity)
  return undefined
}

/** The registered inspection hook belongs to the behavior, not to authored props. */
export function platformInspectorOf(component: Component): PlatformMotion['inspect'] | undefined {
  const registered = motions.get(component.entity)
  return registered?.component === component ? platformMotionOf(component.entity)?.inspect : undefined
}

type Moves = Map<BodyRecord, PlatformPosition>
const offsetOf = (moves: Moves, record: BodyRecord): PlatformPosition => moves.get(record) ?? STILL
const movesWithPlatform = (record: BodyRecord): boolean => record.kind === 'dynamic' || (record.kind === 'kinematic' && !record.platform)

function rising(record: BodyRecord): boolean {
  return record.kind === 'kinematic' ? record.vy > 0 : record.body.linvel().y > SUPPORT_GAP / SIMULATION_STEP
}

/** How far the rest of a platform's move must press into a body to count as squeezing it. */
const SQUEEZE = 1e-3
/** A face closer than this to a body is already touching it: Rapier reports no hit for a cast that starts in exact contact. */
const APPROACH_GAP = 1e-5

interface PushContext {
  delta: PlatformPosition
  hit: Impact
  distance: number
  wanted: PlatformPosition
  stop: Impact
}

/** A set of virtual poses: all the casts in a leg see the same start, including moves from earlier legs. */
class PlatformSweep {
  constructor(private readonly solids: readonly BodyRecord[], private readonly moves: Moves, private readonly platform: BodyRecord) {}

  leg(delta: PlatformPosition, gravity: number): Moves | null {
    const moved: Moves = new Map()
    for (const other of this.solids) {
      // One that goes through the platform is neither carried nor pushed.
      if (!movesWithPlatform(other) || passesThrough(this.platform, other)) continue
      const carry = this.passengerMove(other, delta, gravity)
      if (!carry) return null
      if (carry !== STILL) moved.set(other, carry)
    }
    moved.set(this.platform, delta)
    return moved
  }

  private passengerMove(other: BodyRecord, delta: PlatformPosition, gravity: number): PlatformPosition | null {
    const supported = this.supported(other)
    if (supported && this.jumpClears(other, delta.y, gravity)) return STILL
    if (supported && (!rising(other) || (other.kind === 'kinematic' && delta.y > 0))) {
      const stop = this.clearance(other, delta)
      return stop ? this.riderMove(other, delta, stop) : delta
    }
    return this.push(other, delta)
  }

  private push(other: BodyRecord, delta: PlatformPosition): PlatformPosition | null {
    // A dynamic body is pushed by Rapier on contact: stopping short of it would leave it where it is.
    const gap = other.kind === 'kinematic' ? APPROACH_GAP : 0
    const hit = this.touching(other, delta) ?? this.sweep(this.platform, other, { delta, gap })
    if (!hit) return STILL
    // Push out of the approaching face, not along the platform's tangential travel.
    const distance = Math.max(0, dot(hit.normal, delta)) * (1 - hit.fraction)
    const wanted = times(hit.normal, distance)
    const rest = other.kind === 'kinematic' && wanted.y < -TOUCH * length(wanted) ? REST_GAP : 0
    const stop = this.clearance(other, wanted, { gap: rest })
    if (!stop) return wanted
    if (other.kind !== 'kinematic') return null
    return this.pushCharacterAroundStop(other, { delta, hit, distance, wanted, stop })
  }

  private pushCharacterAroundStop(other: BodyRecord, { delta, hit, distance, wanted, stop }: PushContext): PlatformPosition | null {
    // A capsule cap grazed from the side produces a downward-tilted normal; if the floor blocks downward push, push sideways.
    if (wanted.y < -TOUCH * length(wanted)) {
      const horizontal = Math.hypot(hit.normal.x, hit.normal.z)
      if (horizontal > 0.2) {
        const scale = distance / (horizontal * horizontal)
        const sideways = { x: hit.normal.x * scale, y: 0, z: hit.normal.z * scale }
        const resolved = this.resolveCharacterPush(other, delta, sideways)
        if (resolved) return resolved
      }
      return null
    }
    return this.climbWalkableRamp(other, delta, { wanted, stop })
  }

  private resolveCharacterPush(other: BodyRecord, delta: PlatformPosition, move: PlatformPosition): PlatformPosition | null {
    const stop = this.clearance(other, move)
    if (!stop) {
      return this.squeezes(other, minus(delta, move)) ? null : move
    }
    return this.climbWalkableRamp(other, delta, { wanted: move, stop })
  }

  private climbWalkableRamp(
    other: BodyRecord,
    delta: PlatformPosition,
    { wanted, stop }: { wanted: PlatformPosition; stop: Impact },
  ): PlatformPosition | null {
    const slope = other.rigid?.maxSlope ?? 45
    const up = Math.cos(slope * Math.PI / 180)
    // cast() normal points from the moving character into the obstacle, so a walkable floor/ramp has -normal.y >= up.
    if (-stop.normal.y < up || -stop.normal.y >= 1 - TOUCH) return null
    const moved = stoppedMove(other, wanted, stop)
    const left = minus(wanted, moved)
    const climb = { x: left.x, y: -(stop.normal.x * left.x + stop.normal.z * left.z) / stop.normal.y, z: left.z }
    if (climb.y <= TOUCH || this.clearance(other, climb, { start: moved })) return null
    const total = add(moved, climb)
    return this.squeezes(other, minus(delta, total)) ? null : total
  }

  /** Whether the rest of the platform's move still presses into `other`, measured as a distance: a leftover of microns is not a squeeze. */
  private squeezes(other: BodyRecord, left: PlatformPosition): boolean {
    const hit = this.sweep(this.platform, other, { delta: left })
    return hit !== null && dot(hit.normal, left) * (1 - hit.fraction) > SQUEEZE
  }

  private riderMove(other: BodyRecord, wanted: PlatformPosition, stop: Impact): PlatformPosition | null {
    const allowed = this.slideRider(other, wanted, stop)
    const delta = minus(wanted, allowed)
    // Count the gap the controller would restore by snapping up. When only
    // sideways carry is lost, the deck may still slide under the rider.
    // Only what stops the rider from above keeps it from rising: under a wall that holds it sideways the deck slides on.
    const gap = other.kind === 'kinematic' && delta.y > TOUCH * length(delta) && stop.normal.y > 0.5 ? REST_GAP : 0
    const squeeze = this.sweep(this.platform, other, { delta, gap })
    return squeeze && squeeze.fraction < 1 - TOUCH ? null : allowed
  }

  private jumpClears(record: BodyRecord, rise: number, gravity: number): boolean {
    const { rigid, vy } = record
    if (record.kind !== 'kinematic' || !rigid || vy <= 0) return false
    if (rise <= 0) return true
    const jump = {
      x: rigid.desiredVelocity.x * SIMULATION_STEP + record.displacement.x,
      y: (vy + gravity * rigid.gravityScale * SIMULATION_STEP) * SIMULATION_STEP,
      z: rigid.desiredVelocity.z * SIMULATION_STEP + record.displacement.z,
    }
    if (jump.y <= rise) return false
    const stop = this.clearance(record, jump)
    return (stop ? stoppedMove(record, jump, stop).y : jump.y) >= rise
  }

  private slideRider(other: BodyRecord, wanted: PlatformPosition, stop: Impact): PlatformPosition {
    const moved = stoppedMove(other, wanted, stop)
    // A wall can stop the normal part of carry without stopping the movement along it.
    if (Math.abs(stop.normal.y) > TOUCH) return moved
    const left = minus(wanted, moved)
    const slide = minus(left, times(stop.normal, dot(stop.normal, left)))
    const next = this.clearance(other, slide, { start: moved })
    return add(moved, next ? stoppedMove(other, slide, next) : slide)
  }

  private shapes(record: BodyRecord, walking: boolean, start = STILL): PosedShape[] {
    const offset = add(offsetOf(this.moves, record), start)
    const shapes = walking && record.kind === 'kinematic' && !record.platform ? [record.shape] : record.shapes
    return shapes.filter((shape) => shape.isEnabled()).map((shape) => posed(shape, offset))
  }

  private supported(rider: BodyRecord): boolean {
    const slope = rider.kind === 'kinematic' ? rider.rigid?.maxSlope ?? 45 : 45
    const up = Math.cos(slope * Math.PI / 180)
    const feet = this.shapes(rider, true)
    return this.shapes(this.platform, false).some((floor) => feet.some((foot) => restsOn(foot, floor, up)))
  }

  /** A face that already touches `other` and moves into it: Rapier's cast reports nothing for a start in exact contact. */
  private touching(other: BodyRecord, delta: PlatformPosition): Impact | null {
    for (const a of this.shapes(this.platform, true)) {
      for (const b of this.shapes(other, true)) {
        const normal = touchNormal(a, b, delta)
        if (normal && dot(normal, delta) > TOUCH * length(delta)) return { fraction: 0, normal }
      }
    }
    return null
  }

  private sweep(from: BodyRecord, to: BodyRecord, motion: SweepMotion): Impact | null {
    if (length(motion.delta) <= Number.EPSILON) return null
    let first: Impact | null = null
    for (const a of this.shapes(from, true, motion.start)) {
      for (const b of this.shapes(to, from === this.platform)) {
        const hit = cast(a, b, motion)
        if (hit && (!first || hit.fraction < first.fraction)) first = hit
      }
    }
    return first
  }

  private clearance(other: BodyRecord, wanted: PlatformPosition, options?: { start?: PlatformPosition; gap?: number }): Impact | null {
    let first: Impact | null = null
    for (const stop of this.solids) {
      // Other limbs of the same assembly are not external obstructions to the platform's move.
      if (stop.entity === other.entity || stop === this.platform || passesThrough(other, stop)) continue
      const hit = this.sweep(other, stop, { delta: wanted, start: options?.start, gap: options?.gap })
      if (hit && (!first || hit.fraction < first.fraction)) first = hit
    }
    return first
  }
}

function accumulate(into: Moves, from: Moves): void {
  for (const [record, delta] of from) into.set(record, add(offsetOf(into, record), delta))
}

/** Plans all legs without changing Rapier, so even a block late in a step has no side effects. */
function plan(platform: BodyRecord, solids: readonly BodyRecord[], { accepted, gravity }: { accepted: Moves; gravity: number }): void {
  const step = platformMotionOf(platform.entity)?.prepare(platform.body.translation(), SIMULATION_STEP)
  if (!step) return
  const moves = new Map(accepted)
  const sweep = new PlatformSweep(solids, moves, platform)
  for (const destination of step.destinations) {
    const delta = minus(destination, add(platform.body.translation(), offsetOf(moves, platform)))
    if (!fitsRapier(destination) || !fitsRapier(delta)) return
    if (length(delta) === 0) continue
    const leg = sweep.leg(delta, gravity)
    if (!leg) return
    accumulate(moves, leg)
  }
  for (const [record, delta] of moves) accepted.set(record, delta)
  step.commit()
}

interface PlatformIntegration {
  beforeStep(): void
  afterStep(): void
}

type Drift = { body: BodyRecord['body']; velocity: PlatformPosition; damping: number }

function startDrift({ body, velocity, damping }: Drift): void {
  // Carry is a change of frame, not velocity for Rapier to damp.
  if (damping > 0) body.setLinearDamping(0)
  body.setLinvel(add(body.linvel(), velocity), true)
}

function finishDrift({ body, velocity, damping }: Drift): void {
  if (damping > 0) body.setLinearDamping(damping)
  const relative = minus(body.linvel(), velocity)
  body.setLinvel(times(relative, 1 / (1 + damping * SIMULATION_STEP)), true)
}

/** Poses for character queries are projected first; Rapier still integrates the platform and boxes over the actual step. */
function integrateMoves(raw: RapierWorld, moves: Moves): PlatformIntegration {
  const platforms: { record: BodyRecord; from: PlatformPosition; to: PlatformPosition }[] = []
  const drifts: Drift[] = []
  for (const [record, delta] of moves) {
    const from = record.body.translation()
    const to = add(from, delta)
    if (record.kind === 'dynamic') {
      drifts.push({ body: record.body, velocity: times(delta, 1 / SIMULATION_STEP), damping: record.body.linearDamping() })
    } else {
      record.body.setTranslation(to, true)
      record.body.setNextKinematicTranslation(to)
      if (record.platform) platforms.push({ record, from, to })
    }
  }
  raw.propagateModifiedBodyPositionsToColliders()
  return {
    beforeStep() {
      for (const { record, from, to } of platforms) {
        record.body.setTranslation(from, true)
        record.body.setNextKinematicTranslation(to)
      }
      for (const drift of drifts) startDrift(drift)
      raw.propagateModifiedBodyPositionsToColliders()
    },
    afterStep() {
      for (const drift of drifts) finishDrift(drift)
    },
  }
}

export function preparePlatformMoves(raw: RapierWorld, records: readonly BodyRecord[]): PlatformIntegration | null {
  const solids = records.filter((record) => !record.sensor && record.body.isEnabled())
  const moves: Moves = new Map()
  raw.propagateModifiedBodyPositionsToColliders()
  for (const record of solids) if (record.platform) plan(record, solids, { accepted: moves, gravity: raw.gravity.y })
  return moves.size === 0 ? null : integrateMoves(raw, moves)
}
