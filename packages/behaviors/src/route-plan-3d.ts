import { NAVIGATION_CELL_3D, type NavigationGrid3d } from './navigation-grid-3d.js'
import type { Maneuver3d } from './navigation-maneuvers-3d.js'
import type { GridCell, GridPoint } from './navigation-grid.js'
import { walkWithManeuvers } from './pathfinding-maneuvers.js'
import { squaredDistance, walksOnto, walkToward, type WalkGoal } from './pathfinding.js'

/** The line test looks at every quarter cell along the line, so it never steps over a cell. */
const LINE_SAMPLE = NAVIGATION_CELL_3D / 4

/** A point on the ground plane (`x`, `z` as `x`, `y`) and the height of the feet that stand there. */
export interface Foothold extends GridPoint {
  feet: number
}

export type RoutePoint = GridPoint & { feet?: number; maneuver?: Maneuver3d }

/** What a plan tells a Route to do: walk straight at the goal, or along waypoints that do (`reaches`) or get as near as they can. */
export type RoutePlan = { kind: 'straight' } | { kind: 'waypoints'; waypoints: RoutePoint[]; reaches: boolean }

export const STRAIGHT: RoutePlan = { kind: 'straight' }

const sameColumn = (a: GridCell | null, b: GridCell | null): boolean => a !== null && b !== null && a.column === b.column && a.row === b.row
export const distance = (a: GridPoint, b: GridPoint): number => Math.hypot(b.x - a.x, b.y - a.y)

/** Whether a mover can walk the straight line to the goal (on its requested floor, when layered). */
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
    if (!onto) return sameColumn(cell, goal) && !grid.isWalkable(cell)
    standing = cell
  }
  return true
}

/** The mover's own cell when it stands on it, else the nearest neighbor within a step of its feet. */
function startCell(grid: NavigationGrid3d, from: Foothold, verify: boolean): GridCell | null {
  const own = grid.cellAt(from)
  if (!own) return null
  const resolve = grid.layers ? (cell: GridCell) => resolveStart(grid, from, { cell, verify }) :
    (cell: GridCell) => grid.supports(cell, from.feet) ? cell : null
  return resolve(own) ?? nearestAround(grid, from, resolve)
}

function resolveStart(grid: NavigationGrid3d, from: Foothold, { cell, verify }: { cell: GridCell; verify: boolean }): GridCell | null {
  const node = grid.layers?.resolve(cell, from.feet) ?? null
  if (!verify || !node) return node
  const center = grid.cellCenter(node)
  const feet = grid.groundOf(node)
  return center && feet !== null && lineIsClear(grid, from, { ...center, feet }) ? node : null
}

function goalCell(grid: NavigationGrid3d, to: RoutePoint): GridCell | null {
  const own = grid.cellAt(to)
  if (!own) return null
  if (grid.layers && to.feet !== undefined) return grid.layers.goalIn(own, { ...to, feet: to.feet })
  return grid.isWalkable(own) ? own : nearestAround(grid, to, (cell) => grid.isWalkable(cell) ? cell : null)
}

/** Of the eight cells around the one holding `point`, the nearest one that `resolve` accepts. */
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

/** Keep only the corners a straight walk cannot cut: each waypoint is the farthest the last one sees. */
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

/** Straight when clear, otherwise A* to the goal's cell or the nearest reachable one (ADR 0038). */
export function planRoute3d(grid: NavigationGrid3d, from: Foothold, to: RoutePoint): RoutePlan {
  if (grid.layers) return layeredPlan(grid, from, to)
  if ('maneuvers' in grid) return partialWalk()
  return singleFloorLine(grid, from, to) ? STRAIGHT : searchPlan(grid, from, to)
}

function layeredPlan(grid: NavigationGrid3d, from: Foothold, to: RoutePoint): RoutePlan {
  const trace = layeredTrace(grid, from, to)
  if (trace?.reaches) return STRAIGHT
  const end = walkPrefix(from, trace?.end)
  const exhausted = () => grid.layers?.exhausted === true
  if (end && exhausted()) return partialWalk(end)
  const plan = searchPlan(grid, from, to)
  return 'maneuvers' in grid && end && exhausted() ? bestVerifiedWalk(plan, { from, to, end }) : plan
}

function walkPrefix(from: Foothold, end?: Foothold): Foothold | undefined {
  return end && distance(from, end) > 0 ? end : undefined
}

function searchPlan(grid: NavigationGrid3d, from: Foothold, to: RoutePoint): RoutePlan {
  const verify = 'maneuvers' in grid
  const start = startCell(grid, from, verify)
  if (!start) return grid.layers ? partialWalk() : STRAIGHT
  const goal = { cell: goalCell(grid, to), point: to, verticalCost: heightCost(grid, to) }
  return grid.maneuvers ? maneuverPlan(grid, from, { start, goal }) : walkPlan(grid, from, { start, goal, verify })
}

function walkPlan(grid: NavigationGrid3d, from: Foothold, { start, goal, verify }: { start: GridCell; goal: WalkGoal; verify: boolean }): RoutePlan {
  const { cells, reaches } = walkToward(grid, start, goal)
  const walk = !verify && sameColumn(grid.cellAt(from), start) ? cells : [start, ...cells]
  return { kind: 'waypoints', waypoints: smoothed(grid, from, walk), reaches }
}

function maneuverPlan(grid: NavigationGrid3d, from: Foothold, { start, goal }: { start: GridCell; goal: WalkGoal }): RoutePlan {
  const { layers, maneuvers } = grid
  const { steps, reaches } = walkWithManeuvers(grid, { start, goal }, (cell) => layers && maneuvers?.edges(grid, layers, cell))
  const waypoints: RoutePoint[] = []
  let anchor = from
  let walk = [start]
  for (const { cell, action } of steps) {
    if (action) {
      const approach = smoothed(grid, anchor, walk)
      approach.pop() // The marked take-off replaces the final walking waypoint.
      waypoints.push(...approach, { ...action.from, maneuver: action })
      anchor = action.to
      walk = []
    } else walk.push(cell)
  }
  waypoints.push(...smoothed(grid, anchor, walk))
  return { kind: 'waypoints', waypoints, reaches }
}

function partialWalk(end?: Foothold): RoutePlan {
  return { kind: 'waypoints', waypoints: end ? [end] : [], reaches: false }
}

function bestVerifiedWalk(plan: RoutePlan, { from, to, end }: { from: Foothold; to: RoutePoint; end: Foothold }): RoutePlan {
  if (plan.kind !== 'waypoints' || plan.reaches || plan.waypoints.some((point) => point.maneuver)) return plan
  const proximity = (at: RoutePoint): number => squaredDistance(at, to) + ((at.feet ?? from.feet) - (to.feet ?? from.feet)) ** 2
  return proximity(end) < proximity(plan.waypoints.at(-1) ?? from) ? partialWalk(end) : plan
}

function heightCost(grid: NavigationGrid3d, { feet }: RoutePoint): ((cell: GridCell) => number) | undefined {
  if (!grid.layers || feet === undefined) return undefined
  return (cell) => ((grid.groundOf(cell) ?? feet) - feet) ** 2
}
