import { SIMULATION_STEP, type Entity, type Point3d, type RouteSearch } from '@waica/engine'
import type { PlanarVelocity } from './knockback-3d.js'
import type { GridCell, GridPoint } from './navigation-grid.js'
import { buildNavigationGrid3d, feetOf, NAVIGATION_CELL_3D, navigationAgentOf, type NavigationAgent3d, type NavigationGrid3d, type NavigationOptions3d } from './navigation-grid-3d.js'
import { walksOnto, walkToward } from './pathfinding.js'

/** Simulation Steps between two plans of a Route that reaches its goal: a quarter second. */
const REPLAN_STEPS = 15
/** How far the goal may move from where the last plan took it before the Route plans again at once. */
const REPLAN_DRIFT = 1
/** Within this of a waypoint, the Route turns toward the next one. */
const WAYPOINT_REACHED = 0.3
/** Within this of its goal, a Route walking straight at it has arrived (the 3D Chaser's old dead band); within half a stride, for a mover whose stride is longer. */
export const ROUTE_ARRIVAL = 0.1
/** The line test looks at every quarter cell along the line, so it never steps over a cell. */
const LINE_SAMPLE = NAVIGATION_CELL_3D / 4

/** A point on the ground plane (`x`, `z` as `x`, `y`) and the height of the feet that stand there. */
export interface Foothold extends GridPoint {
  feet: number
}

type RoutePoint = GridPoint & { feet?: number }

/** What a plan tells a Route to do: walk straight at the goal, or along waypoints that do (`reaches`) or get as near as they can. */
export type RoutePlan = { kind: 'straight' } | { kind: 'waypoints'; waypoints: RoutePoint[]; reaches: boolean }

const STRAIGHT: RoutePlan = { kind: 'straight' }

const sameColumn = (a: GridCell | null, b: GridCell | null): boolean => a !== null && b !== null && a.column === b.column && a.row === b.row
const distance = (a: GridPoint, b: GridPoint): number => Math.hypot(b.x - a.x, b.y - a.y)

/**
 * Whether a mover standing at `from` may walk the straight line to `to` on
 * the grid: every cell the line crosses walkable and each a step from the
 * last (diagonals as A* takes them). The mover's own cell counts only when it
 * stands on it. On a layered grid the line must stay on connected ground
 * and end on the requested floor. The unlayered grid retains its exception
 * for a target hugging a wall, but not in a cell blocked by a platform.
 */
export function lineIsClear(grid: NavigationGrid3d, from: Foothold, to: RoutePoint): boolean {
  return grid.layers ? layeredTrace(grid, from, to)?.reaches === true : singleFloorLine(grid, from, to)
}

function layeredTrace(grid: NavigationGrid3d, from: Foothold, to: RoutePoint) {
  const cell = grid.cellAt(to)
  const feet = to.feet ?? (cell && grid.groundOf(cell))
  return feet !== null ? grid.layers?.trace(from, { ...to, feet }) ?? null : null
}

function singleFloorLine(grid: NavigationGrid3d, from: Foothold, to: GridPoint): boolean {
  const goal = grid.cellAt(to)
  let previous = grid.cellAt(from)
  if (!previous || !goal) return false
  let standing = grid.supports(previous, from.feet) ? previous : null
  const samples = Math.max(1, Math.ceil(distance(from, to) / LINE_SAMPLE))
  for (let sample = 1; sample <= samples; sample += 1) {
    const t = sample / samples
    const cell = grid.cellAt({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })
    if (!cell) return false
    if (sameColumn(cell, previous)) continue
    previous = cell
    const onto = standing ? walksOnto(grid, standing, cell) : grid.supports(cell, from.feet)
    if (!onto) return sameColumn(cell, goal) && wallHuggingGoal(grid, cell)
    standing = cell
  }
  // A line wholly within one cell skips the step checks.
  return permitsExactGoal(grid, goal)
}

function wallHuggingGoal(grid: NavigationGrid3d, cell: GridCell): boolean {
  return !grid.isWalkable(cell) && permitsExactGoal(grid, cell)
}

function permitsExactGoal(grid: NavigationGrid3d, cell: GridCell): boolean {
  return !grid.platformBlocks?.(cell)
}

/** The cell a plan starts from: the mover's own when it stands on it, else the nearest neighbor within a step of its feet. */
function startCell(grid: NavigationGrid3d, from: Foothold): GridCell | null {
  const own = grid.cellAt(from)
  if (!own) return null
  const resolve = grid.layers ? (cell: GridCell) => grid.layers?.resolve(cell, from.feet) ?? null :
    (cell: GridCell) => grid.supports(cell, from.feet) ? cell : null
  return resolve(own) ?? nearestAround(grid, from, resolve)
}

/** The cell a plan heads for: the goal's own when walkable, else its nearest walkable neighbor. */
function goalCell(grid: NavigationGrid3d, to: RoutePoint): GridCell | null {
  const own = grid.cellAt(to)
  if (!own || !permitsExactGoal(grid, own)) return null
  if (grid.layers && to.feet !== undefined) {
    return grid.layers.goalIn(own, { ...to, feet: to.feet })
  }
  return grid.isWalkable(own) ? own : nearestAround(grid, to, (cell) => grid.isWalkable(cell) ? cell : null)
}

/** Of the eight cells around the one holding `point`, the one nearest `point` that `accepts`; ties keep the first in row, then column order. */
function nearestAround(grid: NavigationGrid3d, point: GridPoint, resolve: (cell: GridCell) => GridCell | null): GridCell | null {
  const cell = grid.cellAt(point)
  if (!cell) return null
  let best: GridCell | null = null
  let bestDistance = Infinity
  for (let row = cell.row - 1; row <= cell.row + 1; row += 1) {
    for (let column = cell.column - 1; column <= cell.column + 1; column += 1) {
      const around = { column, row }
      const center = grid.cellCenter(around)
      if (!center || sameColumn(around, cell)) continue
      const candidate = resolve(around)
      if (!candidate) continue
      const away = distance(center, point)
      if (away < bestDistance) [best, bestDistance] = [candidate, away]
    }
  }
  return best
}

/** The cells' centers, keeping only the corners a straight walk cannot cut: each waypoint is the farthest the last one sees. */
function smoothed(grid: NavigationGrid3d, from: Foothold, cells: readonly GridCell[]): RoutePoint[] {
  const centers = cells.flatMap((cell) => {
    const center = grid.cellCenter(cell)
    return center ? [{ ...center, feet: grid.groundOf(cell) ?? from.feet }] : []
  })
  const waypoints: RoutePoint[] = []
  let anchor = from
  let next = 0
  while (next < centers.length) {
    let farthest = next
    while (farthest + 1 < centers.length && lineIsClear(grid, anchor, centers[farthest + 1] ?? anchor)) farthest += 1
    anchor = centers[farthest] ?? anchor
    waypoints.push(grid.layers ? anchor : { x: anchor.x, y: anchor.y })
    next = farthest + 1
  }
  return waypoints
}

/**
 * Plans a mover's walk from `from` to `to` over a 3D Navigation Grid (issue
 * #208, ADR 0038): straight when the line between them is clear; otherwise
 * A* from the cell it stands on to the goal's cell (or, out of reach, the
 * nearest reachable one), smoothed into waypoints. If no starting support is
 * found (for example, in the air or on a Moving Platform over a gap), a layered
 * grid returns an empty partial plan; the unlayered grid tries a straight walk to the goal.
 */
export function planRoute3d(grid: NavigationGrid3d, from: Foothold, to: RoutePoint): RoutePlan {
  const straight = directPlan(grid, from, to)
  if (straight) return straight
  const start = startCell(grid, from)
  if (!start) return grid.layers ? { kind: 'waypoints', waypoints: [], reaches: false } : STRAIGHT
  const { cells, reaches } = walkToward(grid, start, { cell: goalCell(grid, to), point: to, verticalCost: heightCost(grid, to) })
  const walk = sameColumn(grid.cellAt(from), start) ? cells : [start, ...cells]
  return { kind: 'waypoints', waypoints: smoothed(grid, from, walk), reaches }
}

function directPlan(grid: NavigationGrid3d, from: Foothold, to: RoutePoint): RoutePlan | null {
  if (!grid.layers) return singleFloorLine(grid, from, to) ? STRAIGHT : null
  const trace = layeredTrace(grid, from, to)
  if (trace?.reaches) return STRAIGHT
  if (!grid.layers.exhausted || !trace || distance(from, trace.end) === 0) return null
  return { kind: 'waypoints', waypoints: [trace.end], reaches: false }
}

function heightCost(grid: NavigationGrid3d, { feet }: RoutePoint): ((cell: GridCell) => number) | undefined {
  if (!grid.layers || feet === undefined) return undefined
  return (cell) => ((grid.groundOf(cell) ?? feet) - feet) ** 2
}

/** The unit direction from `at` to `to` on the ground plane, or null within `arrival` of it. */
function toward(at: GridPoint, to: GridPoint, arrival: number): PlanarVelocity | null {
  const away = distance(at, to)
  return away <= arrival ? null : { x: (to.x - at.x) / away, z: (to.y - at.y) / away }
}

interface RouteGoal {
  to: Foothold
  arrival: number
}

type RouteMove = number | (NavigationOptions3d & { stride?: number })

/** One update's direction and intent, separate from the search the physics phase may run. */
export interface RouteFollow {
  way: PlanarVelocity | null
  pending: boolean
  arrived: boolean
  prepare: (level: object) => RouteSearch | undefined
  canWalk: () => boolean
}

/** A 3D Route's waypoints, waiting age, and Simulation Step cadence (ADR 0038). */
export class Route3d {
  private plan: RoutePlan | null = null
  private plannedFor: Foothold | null = null
  private plannedAt = -Infinity
  private failedLevel: object | null = null
  private waitingSince: number | undefined
  private lastStep = -Infinity
  private floorBand = WAYPOINT_REACHED
  private multiFloor = false

  /** Discards the old walk and its turn, but remembers an unreachable goal's retry delay. */
  reset(): void {
    this.plan = null
    this.waitingSince = undefined
    if (this.failedLevel === null) this.plannedFor = null
  }

  /** Immediately plans if due, for callers managing their own Route outside the Chaser/Patrol scheduler. */
  next(entity: Entity, goal: Point3d, move: RouteMove = 0): PlanarVelocity | null {
    const follow = this.follow(entity, goal, move)
    const world = entity.game.physics.world
    if (world) follow.prepare(world.navigationLevel())?.run()
    return this.direction(entity, routeGoal(goal, move))
  }

  /** Follow the last plan this update; present `prepare` to the scheduler for any new search. */
  follow(entity: Entity, goal: Point3d, move: RouteMove = 0): RouteFollow {
    this.setMultiFloor(typeof move === 'object' && move.multiFloor === true)
    const step = Math.round(entity.game.time.now / SIMULATION_STEP)
    if (step - this.lastStep > 1) this.reset()
    this.lastStep = step
    const aim = routeGoal(goal, move)
    const routes = entity.game.physics.routes
    const agent = navigationAgentOf(entity)
    if (this.multiFloor) this.floorBand = agent ? Math.min(WAYPOINT_REACHED, agent.height / 2) : WAYPOINT_REACHED
    const pending = agent !== null && this.due(aim.to, routes.level, routes.retrySteps)
    const way = this.direction(entity, aim)
    return {
      way,
      pending,
      arrived: way === null && this.plan?.kind !== 'waypoints' && this.atGoal(entity, aim),
      prepare: (level) => agent && this.due(aim.to, level, routes.retrySteps)
        ? { since: this.waitingSince ??= step, run: () => { this.replan(entity, aim, { agent, level }); return undefined } }
        : undefined,
      canWalk: () => this.direction(entity, aim) !== null,
    }
  }

  private setMultiFloor(enabled: boolean): void {
    if (enabled === this.multiFloor) return
    this.multiFloor = enabled
    this.failedLevel = null
    this.reset()
  }

  private atGoal(entity: Entity, { to, arrival }: RouteGoal): boolean {
    const vertical = this.multiFloor ? this.floorBand : Infinity
    return hasReached(this.at(entity), to, { planar: arrival, vertical })
  }

  private direction(entity: Entity, { to, arrival }: RouteGoal): PlanarVelocity | null {
    const at = this.at(entity)
    if (!this.plan) return this.failedFor(to) ? null : toward(at, to, arrival)
    if (this.changedFloor(to)) return null
    if (this.plan.kind === 'straight') return toward(at, to, arrival)
    const waypoint = nextWaypoint(at, this.plan.waypoints, this.floorBand)
    if (waypoint) return toward(at, waypoint, 0)
    if (!this.plan.reaches) return null
    // At the goal's cell: the goal is in plain reach from here.
    this.plan = STRAIGHT
    return toward(at, to, arrival)
  }

  /** Where the mover is on the ground plane; its feet are read from its Collider only when floors are told apart. */
  private at(entity: Entity): Foothold {
    if (this.multiFloor) return groundPoint(entity)
    const { x, y, z } = entity.position
    return { x, y: z, feet: y }
  }

  private changedFloor(to: Foothold): boolean {
    return this.multiFloor && this.plannedFor !== null && Math.abs(this.plannedFor.feet - to.feet) > this.floorBand
  }

  private failedFor(to: Foothold): boolean {
    return this.failedLevel !== null && this.plannedFor !== null && distance(this.plannedFor, to) <= REPLAN_DRIFT && !this.changedFloor(to)
  }

  private due(to: Foothold, level: object, retrySteps: number): boolean {
    if (!this.plannedFor || this.changedFloor(to) || distance(this.plannedFor, to) > REPLAN_DRIFT) return true
    const elapsed = this.lastStep - this.plannedAt
    return this.failedLevel === null ? elapsed >= REPLAN_STEPS : elapsed >= retrySteps || this.failedLevel !== level
  }

  private replan(entity: Entity, { to }: RouteGoal, { agent, level }: { agent: NavigationAgent3d; level: object }): void {
    const { x, y, z } = entity.position
    const feet = y + agent.feet
    const ends = { from: { x, y: feet, z }, to: { x: to.x, y: to.feet, z: to.y }, multiFloor: this.multiFloor }
    const grid = buildNavigationGrid3d(entity.game, ends, agent)
    this.plan = planRoute3d(grid, { x, y: z, feet }, to)
    this.plannedFor = to
    this.plannedAt = this.lastStep
    this.waitingSince = undefined
    this.failedLevel = this.plan.kind === 'waypoints' && !this.plan.reaches ? level : null
  }
}

function groundPoint(entity: Entity): Foothold {
  const { x, y, z } = feetOf(entity)
  return { x, y: z, feet: y }
}

function hasReached(at: Foothold, point: RoutePoint, { planar, vertical }: { planar: number; vertical: number }): boolean {
  return distance(at, point) <= planar && (point.feet === undefined || Math.abs(at.feet - point.feet) <= vertical)
}

function nextWaypoint(at: Foothold, waypoints: RoutePoint[], vertical: number): RoutePoint | undefined {
  const reached = (point: RoutePoint): boolean => hasReached(at, point, { planar: point.feet === undefined ? WAYPOINT_REACHED : WAYPOINT_REACHED / 2, vertical })
  while (waypoints.length > 1 && reached(waypoints[0] ?? at)) waypoints.shift()
  const next = waypoints[0]
  return next && !reached(next) ? next : undefined
}

function routeGoal(goal: Point3d, move: RouteMove): RouteGoal {
  const stride = typeof move === 'number' ? move : move.stride ?? 0
  return { to: { x: goal.x, y: goal.z, feet: goal.y }, arrival: Math.max(ROUTE_ARRIVAL, stride / 2) }
}
