import { Vector3 } from 'three'
import type { Component } from '../component.js'
import type { Entity } from '../entity.js'
import { SIMULATION_STEP } from '../fixed-step.js'
import type { BodyRecord } from './body-sync.js'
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
export function registerPlatformMotion(component: Component, motion: PlatformMotion): void {
  const { entity } = component
  motions.set(entity, { component, motion })
  entity.game.physics.attach(entity)
}

export const platformMotionOf = (entity: Entity): PlatformMotion | undefined => motions.get(entity)?.motion

/** The registered inspection hook belongs to the behavior, not to authored props. */
export function platformInspectorOf(component: Component): PlatformMotion['inspect'] | undefined {
  const registered = motions.get(component.entity)
  return registered?.component === component ? registered.motion.inspect : undefined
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

/** A jump faster than the deck's rise already clears the deck in the character's own move. */
function jumpingClear(record: BodyRecord, delta: PlatformPosition): boolean {
  return record.kind === 'kinematic' && record.vy > 0 && record.vy * SIMULATION_STEP > delta.y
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
function sweptFraction(a: PosedShape, b: PosedShape, delta: PlatformPosition): number {
  const hit = a.shape.castShape(a.at, a.rotation, delta, b.shape, b.at, b.rotation, STILL, 0, 1, false)
  if (!hit) return 1
  if (hit.time_of_impact <= TOUCH) {
    const normal = new Vector3(hit.normal1.x, hit.normal1.y, hit.normal1.z).applyQuaternion(a.rotation)
    if (normal.dot(delta) <= TOUCH * length(delta)) return 1
  }
  return hit.time_of_impact
}

function restsOn(foot: PosedShape, floor: PosedShape, up: number): boolean {
  const contact = floor.shape.contactShape(floor.at, floor.rotation, foot.shape, foot.at, foot.rotation, SUPPORT_GAP)
  return contact !== null && contact.distance >= -SUPPORT_GAP && contact.normal1.y >= up
}

/** A set of virtual poses: all the casts in a leg see the same start, including moves from earlier legs. */
class PlatformSweep {
  constructor(private readonly solids: readonly BodyRecord[], private readonly moves: Moves, private readonly platform: BodyRecord) {}

  leg(delta: PlatformPosition): Moves | null {
    const moved: Moves = new Map()
    for (const other of this.solids) {
      if (!movesWithPlatform(other)) continue
      const supported = this.supported(other)
      if (supported && jumpingClear(other, delta)) continue
      const rider = supported && !rising(other)
      const hit = rider ? 0 : this.sweep(this.platform, other, delta)
      if (hit === 1) continue
      const wanted = times(delta, 1 - hit)
      const allowed = this.clearance(other, wanted)
      // If it only lost some carry, check whether the platform can indeed pass under it.
      if (allowed < 1 && this.squeezes(other, rider, times(delta, 1 - allowed))) return null
      moved.set(other, times(wanted, allowed))
    }
    moved.set(this.platform, delta)
    return moved
  }

  private squeezes(other: BodyRecord, rider: boolean, remainder: PlatformPosition): boolean {
    return !rider || this.sweep(this.platform, other, remainder) < 1 - TOUCH
  }

  private shapes(record: BodyRecord, walking: boolean): PosedShape[] {
    const offset = offsetOf(this.moves, record)
    const shapes = walking && record.kind === 'kinematic' && !record.platform ? [record.shape] : record.shapes
    return shapes.filter((shape) => shape.isEnabled()).map((shape) => posed(shape, offset))
  }

  private supported(rider: BodyRecord): boolean {
    const slope = rider.kind === 'kinematic' ? rider.rigid?.maxSlope ?? 45 : 45
    const up = Math.cos(slope * Math.PI / 180)
    const feet = this.shapes(rider, true)
    return this.shapes(this.platform, false).some((floor) => feet.some((foot) => restsOn(foot, floor, up)))
  }

  private sweep(from: BodyRecord, to: BodyRecord, delta: PlatformPosition): number {
    if (length(delta) === 0) return 1
    let fraction = 1
    for (const a of this.shapes(from, true)) {
      for (const b of this.shapes(to, from === this.platform)) fraction = Math.min(fraction, sweptFraction(a, b, delta))
    }
    return fraction
  }

  private clearance(other: BodyRecord, wanted: PlatformPosition): number {
    let fraction = 1
    for (const stop of this.solids) {
      if (stop === other || stop === this.platform) continue
      fraction = Math.min(fraction, this.sweep(other, stop, wanted))
    }
    if (fraction === 1) return 1
    const skin = other.kind === 'kinematic' ? CHARACTER_SKIN : TOUCH
    return Math.max(0, fraction - skin / length(wanted))
  }
}

function accumulate(into: Moves, from: Moves): void {
  for (const [record, delta] of from) into.set(record, add(offsetOf(into, record), delta))
}

/** Plans all legs without changing Rapier, so even a block late in a step has no side effects. */
function plan(platform: BodyRecord, solids: readonly BodyRecord[], accepted: Moves): void {
  const step = platformMotionOf(platform.entity)?.prepare(platform.body.translation(), SIMULATION_STEP)
  if (!step) return
  const moves = new Map(accepted)
  const sweep = new PlatformSweep(solids, moves, platform)
  for (const destination of step.destinations) {
    const delta = minus(destination, add(platform.body.translation(), offsetOf(moves, platform)))
    if (!fitsRapier(destination) || !fitsRapier(delta)) return
    if (length(delta) === 0) continue
    const leg = sweep.leg(delta)
    if (!leg) return
    accumulate(moves, leg)
  }
  for (const [record, delta] of moves) accepted.set(record, delta)
  step.commit()
}

/** Poses for character queries are projected first; Rapier still integrates the platform and boxes over the actual step. */
export function preparePlatformMoves(raw: RapierWorld, records: readonly BodyRecord[]): {
  beforeStep(): void
  afterStep(): void
} | null {
  const solids = records.filter((record) => !record.sensor && record.body.isEnabled())
  const moves: Moves = new Map()
  raw.propagateModifiedBodyPositionsToColliders()
  for (const record of solids) if (record.platform) plan(record, solids, moves)
  if (moves.size === 0) return null
  const platforms: { record: BodyRecord; from: PlatformPosition; to: PlatformPosition }[] = []
  const drifts: Moves = new Map()
  for (const [record, delta] of moves) {
    const from = record.body.translation()
    const to = add(from, delta)
    if (record.kind === 'dynamic') drifts.set(record, times(delta, 1 / SIMULATION_STEP))
    else {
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
      for (const [record, drift] of drifts) record.body.setLinvel(add(record.body.linvel(), drift), true)
      raw.propagateModifiedBodyPositionsToColliders()
    },
    afterStep() {
      for (const [record, drift] of drifts) record.body.setLinvel(minus(record.body.linvel(), drift), true)
    },
  }
}
