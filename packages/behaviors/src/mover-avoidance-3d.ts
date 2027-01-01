import { SIMULATION_STEP, type Entity } from '@waica/engine'
import type { PlanarVelocity } from './knockback-3d.js'
import { moverFooting } from './mover-footing-3d.js'
import { nearbyMovers, observeMoverStep, type MoverSample } from './mover-neighbors-3d.js'

const LOOK_SECONDS = 0.65
const LEAN_SECONDS = 0.4
const SKIN = 0.04
const BAND_ROUNDING = 0.001
/** Passing at exactly the clearance would count as interfering by a rounding error, and stop beside the blocker. */
const PASSING_ROOM = 0.002
const MIN_LEAN_PROGRESS = 0.1
const WAIT_SECONDS = 1
const STATIONARY_DISTANCE = 0.01
const STILL: PlanarVelocity = { x: 0, z: 0 }
/** Angle in degrees from the Route, tried in order on the preferred side, then the other side. */
const LEAN_ANGLES = [35, 55, 80] as const
const YIELD_ANGLES = [88, 80] as const
export const MAX_FOOTING_CHECKS = 2 * LEAN_ANGLES.length

interface Corridor {
  origin: PlanarVelocity
  right: PlanarVelocity
  limit: number
}

interface Encounter {
  corridor: Corridor
  blocker: Entity
  yielding: boolean
  side?: number
  stoppedSides?: Set<number>
  waiting?: { at: PlanarVelocity; since: number }
}

interface Lean {
  velocity: PlanarVelocity
  direction: number
  side: number
}

/** Holds the corridor fixed while a mover leans and replans in the same encounter. */
const encounters = new WeakMap<Entity, Encounter>()
const corridors = new WeakMap<Entity, Corridor>()
const lastCheck = new WeakMap<Entity, number>()

type Correction = { kind: 'lean' | 'wait'; velocity: PlanarVelocity }
type Footing = NonNullable<ReturnType<typeof moverFooting>>

interface Motion {
  self: MoverSample
  velocity: PlanarVelocity
}

interface Walk extends Motion {
  neighbors: readonly MoverSample[]
  dt: number
}

/** Keeps the actual ask untouched unless a bounded local decision can improve it. */
export function avoidMover(entity: Entity, velocity: PlanarVelocity, dt: number): Correction | undefined {
  if (!validWalk(velocity, dt) || !firstCheck(entity)) return undefined
  const { self, neighbors, exhausted } = nearbyMovers(entity)
  if (!self || exhausted) return undefined
  const walk = { self, velocity, neighbors, dt }
  const held = heldEncounter(self, neighbors)
  const blocker = held?.blocker ?? neighbors.find((other) => interferes(walk, other))
  if (!blocker) {
    releaseEncounter(self)
    return undefined
  }
  return resolveConflict(walk, blocker, held?.band ?? encounterFor(walk, blocker))
}

function resolveConflict(walk: Walk, blocker: MoverSample, band: Encounter): Correction | undefined {
  const footing = moverFooting(walk.self)
  if (!footing) return undefined
  const lean = leanAside(walk, { band, blocker, footing })
  if (footing.exhausted) return undefined
  encounters.set(walk.self.entity, band)
  if (lean) {
    band.waiting = undefined
    if (band.yielding) band.side = lean.direction
    corridors.set(walk.self.entity, band.corridor)
    watchLean(walk, band, lean)
    return { kind: 'lean', velocity: lean.velocity }
  }
  if (blocker.player || walk.self.order > blocker.order) return waitForBlocker(walk.self, blocker, band)
  return undefined
}

function waitForBlocker(self: MoverSample, blocker: MoverSample, band: Encounter): Correction | undefined {
  const now = self.entity.game.time.now
  const waiting = band.waiting
  if (!waiting || Math.hypot(blocker.at.x - waiting.at.x, blocker.at.z - waiting.at.z) > STATIONARY_DISTANCE) {
    band.waiting = { at: blocker.at, since: now }
  } else if (now - waiting.since >= WAIT_SECONDS) {
    // Use the normal walk ask so a Patrol reads an actual physical blockage as usual.
    return undefined
  }
  return { kind: 'wait', velocity: STILL }
}

/** Let the controller resolve the move; skip a side it could not reach for this encounter. */
function watchLean({ self, dt }: Walk, band: Encounter, { velocity, side }: Lean): void {
  observeMoverStep(self.entity, (end) => {
    // A later write (a brake, for example) is not evidence that this side is obstructed.
    if (end.ask.x !== velocity.x || end.ask.z !== velocity.z) return
    const moved = offset(end.at, self.at)
    if (stoppedLean(moved, velocity, { dt, right: band.corridor.right })) (band.stoppedSides ??= new Set()).add(side)
  })
}

function stoppedLean(moved: PlanarVelocity, ask: PlanarVelocity, { dt, right }: { dt: number; right: PlanarVelocity }): boolean {
  const across = dot(ask, right)
  if (Math.abs(across) * dt > BAND_ROUNDING) return dot(moved, right) * Math.sign(across) < Math.abs(across) * dt * MIN_LEAN_PROGRESS
  // At the edge of the band the sideways part may have been clamped away.
  return dot(moved, ask) < dot(ask, ask) * dt * MIN_LEAN_PROGRESS
}

function releaseEncounter(self: MoverSample): void {
  encounters.delete(self.entity)
  const corridor = corridors.get(self.entity)
  if (!corridor) return
  const across = Math.abs(dot(offset(self.at, corridor.origin), corridor.right))
  // A regular walk can recover the line, or carry on into a new corridor outside the lean band.
  if (across <= BAND_ROUNDING || across > corridor.limit + BAND_ROUNDING) corridors.delete(self.entity)
}

function firstCheck(entity: Entity): boolean {
  const step = Math.round(entity.game.time.now / SIMULATION_STEP)
  if (lastCheck.get(entity) === step) return false
  lastCheck.set(entity, step)
  return true
}

function validWalk({ x, z }: PlanarVelocity, dt: number): boolean {
  return dt > 0 && (x !== 0 || z !== 0) && [x, z, x * dt, z * dt].every(physical)
}

const physical = (value: number): boolean => Number.isFinite(Math.fround(value))
const dot = (a: PlanarVelocity, b: PlanarVelocity): number => a.x * b.x + a.z * b.z
const offset = (a: PlanarVelocity, b: PlanarVelocity): PlanarVelocity => ({ x: a.x - b.x, z: a.z - b.z })
const rightOf = ({ x, z }: PlanarVelocity): PlanarVelocity => ({ x: -z, z: x })
const clearanceOf = (a: MoverSample, b: MoverSample): number => a.radius + b.radius + SKIN

function interferes({ self, velocity: ask }: Motion, other: MoverSample, horizon = LOOK_SECONDS): boolean {
  const away = offset(other.at, self.at)
  if (dot(away, ask) <= 0) return false
  const clearance = clearanceOf(self, other)
  // Inside the buffered contact distance, also check against the current pose: the other
  // body's ask might be stopped by a wall or by another character in the same step.
  const span = { clearance, horizon }
  return closesWithin(away, offset(ask, other.pace), span) ||
    (dot(away, away) <= clearance * clearance && closesWithin(away, ask, span))
}

function closesWithin(away: PlanarVelocity, relative: PlanarVelocity, { clearance, horizon }: { clearance: number; horizon: number }): boolean {
  const closing = dot(away, relative)
  if (closing <= 0) return false
  const t = Math.min(horizon, closing / dot(relative, relative))
  return Math.hypot(away.x - relative.x * t, away.z - relative.z * t) < clearance
}

function encounterFor({ self, velocity }: Walk, blocker: MoverSample): Encounter {
  const before = encounters.get(self.entity)
  if (before?.blocker === blocker.entity) return before
  const speed = Math.hypot(velocity.x, velocity.z)
  const side = rightOf(velocity)
  const opposing = dot(velocity, blocker.ask) < -0.5 * speed * Math.hypot(blocker.ask.x, blocker.ask.z)
  const line = corridors.get(self.entity) ?? { origin: self.at, right: { x: side.x / speed, z: side.z / speed } }
  const corridor = { ...line, limit: clearanceOf(self, blocker) + PASSING_ROOM }
  return { corridor, blocker: blocker.entity, yielding: opposing && self.order > blocker.order }
}

/** The later mover keeps its side instead of aiming back into the other walker's line on every replan. */
function heldEncounter(self: MoverSample, neighbors: readonly MoverSample[]) {
  const band = encounters.get(self.entity)
  if (!band?.yielding) return undefined
  const blocker = neighbors.find((other) => other.entity === band.blocker)
  return blocker && dot(offset(blocker.at, self.at), rightOf(band.corridor.right)) < 0 ? { band, blocker } : undefined
}

function leanAside(walk: Walk, { band, blocker, footing }: { band: Encounter; blocker: MoverSample; footing: Footing }): Lean | undefined {
  const { velocity } = walk
  const right = rightOf(velocity)
  const preferred = band.side ?? preferredSide(walk, blocker, right)
  const angles = band.yielding ? YIELD_ANGLES : LEAN_ANGLES
  for (const direction of [preferred, -preferred]) {
    for (const angle of angles) {
      if (footing.exhausted) return undefined
      const requested = rotated(velocity, right, direction * angle)
      // The Route can turn on a replan, so remember the physical side of the fixed corridor.
      const side = Math.sign(dot(requested, band.corridor.right)) || direction
      if (band.stoppedSides?.has(side)) continue
      const lean = withinBand(walk, requested, band.corridor)
      if (canLean(walk, lean, footing)) return { velocity: lean, direction, side }
    }
  }
  return undefined
}

function preferredSide({ self, velocity }: Walk, other: MoverSample, right: PlanarVelocity): number {
  // Both take their own right on head-on encounters; in a queue lean away from the body ahead.
  if (dot(velocity, other.ask) < 0) return 1
  return dot(offset(other.at, self.at), right) > 0 ? -1 : 1
}

function rotated(velocity: PlanarVelocity, right: PlanarVelocity, degrees: number): PlanarVelocity {
  const radians = degrees * Math.PI / 180
  const forward = Math.cos(radians)
  const across = Math.sin(radians)
  return { x: forward * velocity.x + across * right.x, z: forward * velocity.z + across * right.z }
}

function withinBand({ self, dt }: Walk, lean: PlanarVelocity, band: Corridor): PlanarVelocity {
  const across = dot(lean, band.right)
  const current = dot(offset(self.at, band.origin), band.right)
  const next = Math.max(-band.limit, Math.min(band.limit, current + across * dt))
  // Cap just the lateral part, without making a lean retreat even if physics pushed the body out of the band.
  const allowed = Math.sign(across) * Math.max(0, Math.sign(across) * (next - current) / dt)
  const remove = across - allowed
  const forward = { x: band.right.z, z: -band.right.x }
  const backwards = Math.min(0, dot(lean, forward))
  return { x: lean.x - band.right.x * remove - forward.x * backwards, z: lean.z - band.right.z * remove - forward.z * backwards }
}

function canLean({ self, neighbors, dt, velocity }: Walk, lean: PlanarVelocity, footing: Footing): boolean {
  const motion = { self, velocity: lean }
  if (dot(lean, velocity) <= 0 || neighbors.some((other) => interferes(motion, other, LEAN_SECONDS))) return false
  return footing.supports({ x: self.at.x + lean.x * dt, y: self.at.y, z: self.at.z + lean.z * dt })
}
