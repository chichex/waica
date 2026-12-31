import { Vector3 } from 'three'
import type { Component } from '../component.js'
import type { Entity } from '../entity.js'
import { SIMULATION_STEP } from '../fixed-step.js'
import type { BodyRecord } from './body-sync.js'
import { REST_GAP } from './character-controller.js'
import type { RapierCollider, RapierWorld } from './rapier-module.js'

export interface PlatformPosition {
  x: number
  y: number
  z: number
}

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

const STILL = { x: 0, y: 0, z: 0 }
const TOUCH = 1e-4
const SUPPORT_GAP = 0.04
const CHARACTER_SKIN = 0.011
const add = (a: PlatformPosition, b: PlatformPosition): PlatformPosition => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const minus = (a: PlatformPosition, b: PlatformPosition): PlatformPosition => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const times = ({ x, y, z }: PlatformPosition, by: number): PlatformPosition => ({ x: x * by, y: y * by, z: z * by })
const length = ({ x, y, z }: PlatformPosition): number => Math.hypot(x, y, z)
const fitsRapier = ({ x, y, z }: PlatformPosition): boolean => [x, y, z].every((axis) => Number.isFinite(Math.fround(axis)))

type Moves = Map<BodyRecord, PlatformPosition>
const offsetOf = (moves: Moves, record: BodyRecord): PlatformPosition => moves.get(record) ?? STILL
const movesWithPlatform = (record: BodyRecord): boolean => record.kind === 'dynamic' || (record.kind === 'kinematic' && !record.platform)

function rising(record: BodyRecord): boolean {
  return record.kind === 'kinematic' ? record.vy > 0 : record.body.linvel().y > SUPPORT_GAP / SIMULATION_STEP
}

interface Impact {
  fraction: number
  normal: Vector3
}

interface SweepMotion {
  delta: PlatformPosition
  start?: PlatformPosition
  gap?: number
}

interface PosedShape {
  shape: RapierCollider['shape']
  rotation: ReturnType<RapierCollider['rotation']>
  at: PlatformPosition
}

function posed(shape: RapierCollider, offset: PlatformPosition): PosedShape {
  return { shape: shape.shape, rotation: shape.rotation(), at: add(shape.translation(), offset) }
}

/** A cast whose initial contact is tangent to the motion (or moving away) is not a stop. */
function cast(a: PosedShape, b: PosedShape, { delta, gap = 0 }: SweepMotion): Impact | null {
  const hit = a.shape.castShape(a.at, a.rotation, delta, b.shape, b.at, b.rotation, STILL, gap, 1, false)
  if (!hit || hit.time_of_impact >= 1) return null
  const normal = new Vector3(hit.normal1.x, hit.normal1.y, hit.normal1.z).applyQuaternion(a.rotation)
  if (hit.time_of_impact <= TOUCH && normal.dot(delta) <= TOUCH * length(delta)) return null
  return { fraction: hit.time_of_impact, normal }
}

function stoppedMove(record: BodyRecord, wanted: PlatformPosition, stop: Impact): PlatformPosition {
  const skin = record.kind === 'kinematic' ? CHARACTER_SKIN : TOUCH
  return times(wanted, Math.max(0, stop.fraction - skin / length(wanted)))
}

function restsOn(foot: PosedShape, floor: PosedShape, up: number): boolean {
  const contact = floor.shape.contactShape(floor.at, floor.rotation, foot.shape, foot.at, foot.rotation, SUPPORT_GAP)
  return contact !== null && contact.distance >= -SUPPORT_GAP && contact.normal1.y >= up
}

/** A set of virtual poses: all the casts in a leg see the same start, including moves from earlier legs. */
class PlatformSweep {
  constructor(private readonly solids: readonly BodyRecord[], private readonly moves: Moves, private readonly platform: BodyRecord) {}

  leg(delta: PlatformPosition, gravity: number): Moves | null {
    const moved: Moves = new Map()
    for (const other of this.solids) {
      if (!movesWithPlatform(other)) continue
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
    if (supported && !rising(other)) {
      const stop = this.clearance(other, delta)
      return stop ? this.riderMove(other, delta, stop) : delta
    }
    return this.push(other, delta)
  }

  private push(other: BodyRecord, delta: PlatformPosition): PlatformPosition | null {
    const hit = this.sweep(this.platform, other, { delta })
    if (!hit) return STILL
    // Push out of the approaching face, not along the platform's tangential travel.
    const distance = Math.max(0, hit.normal.dot(delta)) * (1 - hit.fraction)
    const wanted = times(hit.normal, distance)
    return this.clearance(other, wanted) ? null : wanted
  }

  private riderMove(other: BodyRecord, wanted: PlatformPosition, stop: Impact): PlatformPosition | null {
    const allowed = this.slideRider(other, wanted, stop)
    const delta = minus(wanted, allowed)
    // Count the gap the controller would restore by snapping up. When only
    // sideways carry is lost, the deck may still slide under the rider.
    const gap = other.kind === 'kinematic' && delta.y > TOUCH ? REST_GAP : 0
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
    const slide = minus(left, times(stop.normal, stop.normal.dot(left)))
    const next = this.clearance(other, slide, moved)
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

  private clearance(other: BodyRecord, wanted: PlatformPosition, start = STILL): Impact | null {
    let first: Impact | null = null
    for (const stop of this.solids) {
      if (stop === other || stop === this.platform) continue
      const hit = this.sweep(other, stop, { delta: wanted, start })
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
