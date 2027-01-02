import { RigidBody, SIMULATION_STEP, type Entity, type Game, type Point3d } from '@waica/engine'
import { Chaser } from './chaser.js'
import type { PlanarVelocity } from './knockback-3d.js'
import { navigationAgentOf } from './navigation-grid-3d.js'
import { Patrol } from './patrol.js'
import { isPlayer } from './player-identity.js'

export const MOVER_LOOK_AHEAD = 3
export const MAX_MOVER_VISITS = 24
export const MAX_MOVER_NEIGHBORS = 6

export interface MoverSample {
  entity: Entity
  at: Point3d
  ask: PlanarVelocity
  /** The ask, or nothing while something holds the body where it is. */
  pace: PlanarVelocity
  radius: number
  feet: number
  top: number
  order: number
  player: boolean
}

interface Snapshot {
  step: number
  samples: Map<Entity, MoverSample>
  cells: Map<string, MoverSample[]>
  player?: MoverSample
}

interface NearbyMovers {
  self?: MoverSample
  neighbors: MoverSample[]
  visits: number
  exhausted: boolean
}

const stepOf = (game: Game): number => Math.round(game.time.now / SIMULATION_STEP)
const cellOf = (coordinate: number): number => Math.floor(coordinate / MOVER_LOOK_AHEAD)
const cellKey = (x: number, z: number): string => `${x}:${z}`

/** A body that makes less than this share of its ask is held by something. */
const MIN_PROGRESS = 0.1

function paceOf(ask: PlanarVelocity, at: Point3d, before: Point3d | undefined): PlanarVelocity {
  if (!before) return { x: ask.x, z: ask.z }
  const progress = (at.x - before.x) * ask.x + (at.z - before.z) * ask.z
  const held = progress < (ask.x * ask.x + ask.z * ask.z) * SIMULATION_STEP * MIN_PROGRESS
  return held ? { x: 0, z: 0 } : { x: ask.x, z: ask.z }
}

function sample(entity: Entity, order: number, before: Point3d | undefined): MoverSample | undefined {
  const body = entity.get(RigidBody)
  if (!body) return undefined
  const player = isPlayer(entity)
  if (!player && (body.type !== 'kinematic' || !enabled(entity))) return undefined
  if (!entity.game.physics.world?.recordOf(entity)) return undefined
  const agent = navigationAgentOf(entity)
  if (!agent) return undefined
  const { x, y, z } = entity.position
  const ask = body.desiredVelocity
  const feet = y + agent.feet
  const top = feet + agent.height
  if (![x, y, z, ask.x, ask.z, agent.radius, feet, top].every(physical) || ![cellOf(x), cellOf(z)].every(Number.isSafeInteger)) return undefined
  return { entity, at: { x, y, z }, ask: { ...ask }, pace: paceOf(ask, { x, y, z }, before), radius: agent.radius, feet, top, order, player }
}

function enabled(entity: Entity): boolean {
  return entity.get(Chaser)?.avoidMovers === true || entity.get(Patrol)?.avoidMovers === true
}

const physical = (value: number): boolean => Number.isFinite(Math.fround(value))

type StepObserver = (mover: MoverSample) => void

function capture(game: Game, observers: ReadonlyMap<Entity, StepObserver>, last: Snapshot | undefined): Snapshot {
  const step = stepOf(game)
  const before = last?.step === step - 1 ? last.samples : undefined
  const snapshot: Snapshot = { step, samples: new Map(), cells: new Map() }
  game.entities.forEach((entity, order) => {
    const mover = sample(entity, order, before?.get(entity)?.at)
    if (!mover) return
    observers.get(entity)?.(mover)
    snapshot.samples.set(entity, mover)
    if (mover.player) snapshot.player ??= mover
    else insert(snapshot.cells, mover)
  })
  return snapshot
}

function insert(cells: Snapshot['cells'], mover: MoverSample): void {
  const key = cellKey(cellOf(mover.at.x), cellOf(mover.at.z))
  const cell = cells.get(key)
  if (!cell) cells.set(key, [mover])
  // The extra entry records overflow without storing an unbounded bucket.
  else if (cell.length <= MAX_MOVER_VISITS) cell.push(mover)
}

const histories = new WeakMap<Game, { read: () => Snapshot | undefined; observers: Map<Entity, StepObserver> }>()

/** Observe the result of this step's ask even if the next route search is deferred. */
export function observeMoverStep(entity: Entity, observe: StepObserver): void {
  histories.get(entity.game)?.observers.set(entity, observe)
}

/** Capture after movement, before any component can change the next step's ask. */
function previousStep(game: Game): Snapshot | undefined {
  let history = histories.get(game)
  if (!history) {
    let snapshot: Snapshot | undefined
    let requested = -Infinity
    const observers = new Map<Entity, StepObserver>()
    game.onUpdate(() => {
      const step = stepOf(game)
      snapshot = game.space === '3d' && step - requested <= 1 ? capture(game, observers, snapshot) : undefined
      observers.clear()
    })
    history = { observers, read: () => {
      requested = stepOf(game)
      return snapshot?.step === requested - 1 ? snapshot : undefined
    } }
    histories.set(game, history)
  }
  return history.read()
}

function relevant(self: MoverSample, other: MoverSample): boolean {
  const near = self !== other && other.entity.alive && self.feet < other.top && other.feet < self.top && distance(self, other) <= MOVER_LOOK_AHEAD
  return near && !goesThrough(self.entity, other.entity)
}

/** One that it goes through (`Collider.passesThrough`) is not in its way. */
function goesThrough(self: Entity, other: Entity): boolean {
  const world = self.game.physics.world
  return world?.passing.between(world.recordOf(self), world.recordOf(other)) === true
}

const distance = (a: MoverSample, b: MoverSample): number => Math.hypot(a.at.x - b.at.x, a.at.z - b.at.z)

/** At most nine cells and a shared visit cap, then the closest movers (ties in scene order). */
export function nearbyMovers(entity: Entity): NearbyMovers {
  const snapshot = previousStep(entity.game)
  const self = snapshot?.samples.get(entity)
  const result: NearbyMovers = { self, neighbors: [], visits: 0, exhausted: false }
  if (!snapshot || !self || self.player) return result
  const origin = { x: cellOf(self.at.x), z: cellOf(self.at.z) }
  const found = collect(snapshot, origin, result)
  if (result.exhausted) return result
  const nearest = (a: MoverSample, b: MoverSample) => distance(self, a) - distance(self, b) || a.order - b.order
  result.neighbors = found.sort(nearest).slice(0, MAX_MOVER_NEIGHBORS)
  const player = snapshot.player
  if (player && relevant(self, player)) {
    result.neighbors.push(player)
    result.neighbors.sort(nearest)
  }
  return result
}

function collect(snapshot: Snapshot, origin: { x: number; z: number }, result: NearbyMovers): MoverSample[] {
  const found: MoverSample[] = []
  const { self } = result
  if (!self) return found
  for (const dx of [-1, 0, 1]) {
    for (const dz of [-1, 0, 1]) {
      const cell = snapshot.cells.get(cellKey(origin.x + dx, origin.z + dz))
      if (!cell) continue
      if (!visit(cell, { self, result, found })) return found
    }
  }
  return found
}

function visit(cell: MoverSample[], { self, result, found }: { self: MoverSample; result: NearbyMovers; found: MoverSample[] }): boolean {
  for (const other of cell) {
    if (result.visits === MAX_MOVER_VISITS) {
      result.exhausted = true
      return false
    }
    result.visits += 1
    if (relevant(self, other)) found.push(other)
  }
  return true
}
