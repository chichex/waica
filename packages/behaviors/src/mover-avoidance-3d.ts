import { RigidBody, SIMULATION_STEP, type Entity, type Point3d } from '@waica/engine'
import type { PlanarVelocity } from './knockback-3d.js'
import { nearbyMovers, type MoverSample } from './mover-neighbors-3d.js'

const LOOK_SECONDS = 0.65
const LEAN_SECONDS = 0.4
const SKIN = 0.04
const STILL: PlanarVelocity = { x: 0, z: 0 }
/** Angle in degrees from the Route, tried in order on the preferred side, then the other side. */
const LEAN_ANGLES = [35, 55, 80] as const
const YIELD_ANGLES = [88, 80] as const
export const MAX_FOOTING_CHECKS = 2 * LEAN_ANGLES.length
/** A small central footprint rules out hanging off an edge on the rim of a capsule. */
export const CENTER_FOOTING_RADIUS = 0.005
const DOWN = { x: 0, y: -1, z: 0 }
const GROUND = { without: [RigidBody] }

interface Encounter {
  origin: PlanarVelocity
  right: PlanarVelocity
  blocker: Entity
  yielding: boolean
  side?: number
}

/** Holds the corridor fixed while a mover leans and replans in the same encounter. */
const encounters = new WeakMap<Entity, Encounter>()
const lastCheck = new WeakMap<Entity, number>()

type Correction = { kind: 'lean' | 'wait' | 'priority'; velocity: PlanarVelocity }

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
    encounters.delete(entity)
    return undefined
  }
  return resolveConflict(walk, blocker, held?.band ?? encounterFor(walk, blocker))
}

function resolveConflict(walk: Walk, blocker: MoverSample, band: Encounter): Correction {
  const lean = leanAside(walk, { band, blocker })
  if (lean) return { kind: 'lean', velocity: lean }
  if (blocker.player || walk.self.order > blocker.order) return { kind: 'wait', velocity: STILL }
  return { kind: 'priority', velocity: walk.velocity }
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

function interferes({ self, velocity: ask }: Motion, other: MoverSample, horizon = LOOK_SECONDS): boolean {
  const away = offset(other.at, self.at)
  if (dot(away, ask) <= 0) return false
  const clearance = self.radius + other.radius + SKIN
  // Inside the buffered contact distance, also check against the current pose: the other
  // body's ask might be stopped by a wall or by another character in the same step.
  const span = { clearance, horizon }
  return closesWithin(away, offset(ask, other.ask), span) ||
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
  return { origin: self.at, right: { x: side.x / speed, z: side.z / speed }, blocker: blocker.entity, yielding: opposing && self.order > blocker.order }
}

/** The later mover keeps its side instead of aiming back into the other walker's line on every replan. */
function heldEncounter(self: MoverSample, neighbors: readonly MoverSample[]) {
  const band = encounters.get(self.entity)
  if (!band?.yielding) return undefined
  const blocker = neighbors.find((other) => other.entity === band.blocker)
  return blocker && dot(offset(blocker.at, self.at), rightOf(band.right)) < 0 ? { band, blocker } : undefined
}

function leanAside(walk: Walk, { band, blocker }: { band: Encounter; blocker: MoverSample }): PlanarVelocity | undefined {
  const { self, velocity } = walk
  const side = rightOf(velocity)
  const preferred = band.side ?? preferredSide(walk, blocker, side)
  encounters.set(self.entity, band)
  const angles = band.yielding ? YIELD_ANGLES : LEAN_ANGLES
  const directions = band.side === undefined ? [preferred, -preferred] : [preferred]
  for (const direction of directions) {
    for (const angle of angles) {
      const lean = withinBand(walk, rotated(velocity, side, direction * angle), band)
      if (!canLean(walk, lean)) continue
      if (band.yielding) band.side = direction
      return lean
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

function withinBand({ self, dt }: Walk, lean: PlanarVelocity, band: Encounter): PlanarVelocity {
  const across = dot(lean, band.right)
  const current = dot(offset(self.at, band.origin), band.right)
  const bound = 2 * self.radius
  const next = Math.max(-bound, Math.min(bound, current + across * dt))
  // Cap just the lateral part, without making a lean retreat even if physics pushed the body out of the band.
  const allowed = Math.sign(across) * Math.max(0, Math.sign(across) * (next - current) / dt)
  const remove = across - allowed
  return { x: lean.x - band.right.x * remove, z: lean.z - band.right.z * remove }
}

function canLean({ self, neighbors, dt, velocity }: Walk, lean: PlanarVelocity): boolean {
  const motion = { self, velocity: lean }
  if (dot(lean, velocity) <= 0 || neighbors.some((other) => interferes(motion, other, LEAN_SECONDS))) return false
  const at = { x: self.at.x + lean.x * dt, y: self.at.y, z: self.at.z + lean.z * dt }
  return hasFooting(self, at)
}

function hasFooting({ entity, feet }: MoverSample, at: Point3d): boolean {
  const world = entity.game.physics.world
  const probe = world?.navigationTerrain().maneuverProbe(entity)
  if (!probe || ![at.x, at.y, at.z, feet].every(physical)) return false
  const contact = probe.ground(at)
  if (!contact?.ground || contact.gap > probe.groundReach) return false
  const center = { ...at, y: feet + probe.groundReach }
  const below = { shape: 'sphere' as const, center, radius: CENTER_FOOTING_RADIUS }
  const support = entity.game.query.cast(below, DOWN, 2 * probe.groundReach, GROUND)
  return !!support && support.normal.y > 0
}
