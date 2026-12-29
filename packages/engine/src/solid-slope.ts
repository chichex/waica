import { collisionBody } from './collision-body.js'
import { collisionOverlap, type CollisionBody } from './collision-shape.js'
import type { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import { sceneSolids } from './scene-solids.js'
import { resolveSolidAxis } from './solid-axis.js'

/**
 * The run, in world units, over which a blocked walker judges how steep the
 * surface ahead is. It is fixed, so whether a surface is walkable never
 * depends on how fast the walker goes, and short, so the wall after a slope
 * is not judged as part of it.
 */
const SLOPE_PROBE = 1 / 32
/** Lets a slope exactly as steep as the limit count as walkable despite rounding. */
const SLOPE_MARGIN = 1 + 1e-6
/** How far below its feet a body still counts as standing on a Solid. */
export const UNDERFOOT = 1 / 64
const LIFT_ITERATIONS = 14

/** The body a walk or a snap moves, and the Solids it ignores. */
export interface SolidBodyOptions {
  /** The moving entity. */
  entity: Entity
  /** Current world-space collision body; read again as the position changes. One that grows or shifts as it moves passes `solids` (`SolidAxisOptions.body`). */
  body: () => CollisionBody
  /** Solids it ignores entirely: the one-way platforms it is dropping through. */
  passThrough?: ReadonlySet<Solid>
  /**
   * The Solids it moves among, for a caller that makes several moves in one
   * Simulation Step and reads them once: `nearSolids` around all of them.
   * When absent, `walkSolidSlopes` reads every Solid of the scene, and the
   * other helpers the ones near their move.
   */
  solids?: readonly Solid[]
}

/** A walk with the scene's Solids read once, shared by every move and probe it makes. */
type ScopedWalk = SolidWalkOptions & { solids: readonly Solid[] }

export interface SolidWalkOptions extends SolidBodyOptions {
  /** Known pre-move x; the entity's x already holds the target. */
  previous: number
  /** The steepest surface it walks up, in degrees from horizontal (0 to 89). */
  maxSlope: number
  /** Whether it walks on the ground this move. Only a grounded walker climbs. */
  grounded: boolean
}

export interface SolidSnapOptions extends SolidBodyOptions {
  /** How far below its feet it still looks for ground. */
  distance: number
  /** Receives each nearest Solid it comes to rest on. */
  onContact?: (solid: Solid) => void
}

/**
 * The most a walkable surface rises or falls over a horizontal `run`, never
 * judged over less than the fixed probe: how far a walker climbs in one move
 * and how far below it still finds the ground it walks down.
 */
export function slopeRise(run: number, maxSlope: number): number {
  const degrees = Number.isFinite(maxSlope) ? Math.min(Math.max(maxSlope, 0), 89) : 0
  return Math.max(Math.abs(run), SLOPE_PROBE) * Math.tan((degrees * Math.PI) / 180) * SLOPE_MARGIN
}

/**
 * Moves a walker along x across the scene's Solids. A surface no steeper
 * than `maxSlope` does not stop it: a grounded walker lifts itself over the
 * slope by the rise its run allows (the caller's ground snap settles it back
 * onto the slope), and an airborne one stays flush against it without losing
 * speed. A grounded walker also steps onto a one-way Solid it walks into
 * within that rise, such as a one-way slope; a deeper one it passes through.
 * Returns whether a wall, or a surface steeper than `maxSlope`, stopped it.
 */
export function walkSolidSlopes(walk: SolidWalkOptions): boolean {
  const options: ScopedWalk = { ...walk, solids: walk.solids ?? sceneSolids(walk.entity.game, walk.entity) }
  const { entity, previous, body, grounded, passThrough, solids } = options
  const target = entity.position.x
  const maxLift = grounded ? slopeRise(target - previous, options.maxSlope) : 0
  const outside = maxLift > 0 ? oneWayOutside(options, previous) : []
  let stopped = resolveSolidAxis({ entity, axis: 'x', previous, body, passThrough, solids })
  if (stopped) {
    if (!walkableAhead(options, Math.sign(target - previous))) return true
    if (!grounded) return false
    stopped = climb(options, target)
  }
  if (outside.length > 0) liftOntoOneWay(options, outside, maxLift)
  return stopped
}

/**
 * Moves a body down onto the ground at most `distance` below it, the way a
 * walker sticks to a slope it walks down; a body with no ground that close
 * stays where it was. Returns whether it found ground.
 */
export function snapToSolidGround({ entity, body, distance, passThrough, solids, onContact }: SolidSnapOptions): boolean {
  if (!(distance > 0)) return false
  const position = entity.position
  const previous = position.y
  position.y = previous - distance
  if (resolveSolidAxis({ entity, axis: 'y', previous, body, passThrough, solids, onContact })) return true
  position.y = previous
  return false
}

/** The nearest Solids right under a body's feet, the ones it stands on; empty in the air. */
export function solidsUnderfoot({ entity, body, passThrough, solids }: SolidBodyOptions): Solid[] {
  const position = entity.position
  const previous = position.y
  const found: Solid[] = []
  position.y = previous - UNDERFOOT
  resolveSolidAxis({
    entity,
    axis: 'y',
    previous,
    body,
    passThrough,
    solids,
    onContact: (solid) => found.push(solid),
  })
  position.y = previous
  return found
}

const overlaps = (body: CollisionBody, solid: Solid): boolean =>
  collisionOverlap(body, collisionBody(solid))

/** The Solids that stop a walker moving sideways or up: not one-way, not passed through. */
function walkingSolids({ solids, passThrough }: ScopedWalk): Solid[] {
  return solids.filter((solid) => !solid.oneWay && !passThrough?.has(solid))
}

/**
 * Whether the surface a walker is flush against is walkable: lifted by the
 * steepest walkable rise over the probe run and moved that run toward
 * `direction`, it overlaps no Solid it was not already overlapping.
 */
function walkableAhead(options: ScopedWalk, direction: number): boolean {
  const { entity, body, maxSlope } = options
  const position = entity.position
  const x = position.x
  const y = position.y
  const solids = walkingSolids(options)
  const ignored = new Set(solids.filter((solid) => overlaps(body(), solid)))
  position.x = x + direction * SLOPE_PROBE
  position.y = y + slopeRise(SLOPE_PROBE, maxSlope)
  const free = !solids.some((solid) => !ignored.has(solid) && overlaps(body(), solid))
  position.x = x
  position.y = y
  return free
}

/**
 * Lifts a walker stopped flush against a walkable slope by the rise its
 * remaining run allows (a ceiling stops the lift), then moves it on to
 * `target`. Returns whether a wall stops it again on the way.
 */
function climb(options: ScopedWalk, target: number): boolean {
  const { entity, body, passThrough, maxSlope, solids } = options
  const position = entity.position
  const flushX = position.x
  const baseY = position.y
  position.y = baseY + slopeRise(target - flushX, maxSlope)
  resolveSolidAxis({ entity, axis: 'y', previous: baseY, body, passThrough, solids })
  position.x = target
  if (!resolveSolidAxis({ entity, axis: 'x', previous: flushX, body, passThrough, solids })) return false
  return !walkableAhead(options, Math.sign(target - flushX))
}

/**
 * The one-way Solids, not passed through, that the walker does not overlap
 * with its x at `at` and its y where it is: the ones it can walk into.
 */
function oneWayOutside(options: ScopedWalk, at: number): Solid[] {
  const { entity, body, passThrough, solids } = options
  if (!solids.some((solid) => solid.oneWay)) return []
  const position = entity.position
  const x = position.x
  position.x = at
  const found = solids.filter(
    (solid) => solid.oneWay && !passThrough?.has(solid) && !overlaps(body(), solid),
  )
  position.x = x
  return found
}

/**
 * Lifts a grounded walker onto the one-way Solids it walked into this move
 * (those of `outside`, which it started outside of, that it now overlaps),
 * when a lift of at most `maxLift` clears them all, and by no more than that
 * takes: walking up a one-way slope, or onto a one-way ledge just above its
 * feet. A deeper entry passes through.
 */
function liftOntoOneWay(options: ScopedWalk, outside: readonly Solid[], maxLift: number): void {
  const { entity, body, passThrough, solids } = options
  const position = entity.position
  const entered = outside.filter((solid) => overlaps(body(), solid))
  if (entered.length === 0) return
  const enteredAny = (): boolean => entered.some((solid) => overlaps(body(), solid))
  const baseY = position.y
  position.y = baseY + maxLift
  resolveSolidAxis({ entity, axis: 'y', previous: baseY, body, passThrough, solids })
  if (enteredAny()) {
    position.y = baseY
    return
  }
  let low = 0
  let high = position.y - baseY
  for (let iteration = 0; iteration < LIFT_ITERATIONS; iteration++) {
    const middle = (low + high) / 2
    position.y = baseY + middle
    if (enteredAny()) low = middle
    else high = middle
  }
  position.y = baseY + high
}
