import type { GridCell, NavigationGrid } from './navigation-grid.js'
import { key, nearestOf, neighbors, OpenList, squaredDistance, type OpenEntry, type WalkGoal } from './pathfinding.js'

interface ManeuverEdge<Action> {
  cell: GridCell
  action: Action
}

interface ManeuverRings<Action> {
  maxRing: number
  atRing: (ring: number) => Iterable<ManeuverEdge<Action>>
}

interface RouteNode<Action> {
  cell: GridCell
  previous?: RouteNode<Action>
  action?: Action
  cost: number
  used: boolean
}

interface RouteEntry<Action> extends OpenEntry {
  node: RouteNode<Action>
  ring: number
  rings?: ManeuverRings<Action>
}

const planarCost = (a: GridCell, b: GridCell): number => Math.hypot(a.column - b.column, a.row - b.row)
const COST_SLACK = 1e-9

type EdgeSource<Action> = (cell: GridCell) => ManeuverRings<Action> | undefined
type ManeuverStep<Action> = { cell: GridCell; action?: Action }
type Result<Action> = { steps: ManeuverStep<Action>[]; reaches: boolean }

/** A* with planar-cost transitions. Keep walk-only states even when a cheaper flight
 * reaches the same node: those states are also the safe fallback on exhaustion. */
export function walkWithManeuvers<Action>(grid: NavigationGrid, { start, goal }: { start: GridCell; goal: WalkGoal }, edges: EdgeSource<Action>): Result<Action> {
  return new ManeuverSearch(grid, goal, edges).run(start)
}

class ManeuverSearch<Action> {
  private readonly open = new OpenList<RouteEntry<Action>>()
  private readonly walked = new Map<string, RouteNode<Action>>()
  private readonly flew = new Map<string, RouteNode<Action>>()
  private readonly aim: string | null
  private order = 0

  constructor(private readonly grid: NavigationGrid, private readonly goal: WalkGoal, private readonly edges: EdgeSource<Action>) {
    this.aim = goal.cell && key(goal.cell)
  }

  run(start: GridCell): Result<Action> {
    this.offer({ cell: start, cost: 0, used: false })
    let best: RouteNode<Action> | undefined
    for (let entry = this.open.pop(); entry; entry = this.open.pop()) {
      if (this.grid.outOfWork?.()) break
      if (best && entry.f > best.cost + COST_SLACK) return { steps: routeTo(best), reaches: true }
      const { node } = entry
      if (this.scores(node).get(entry.key) !== node) continue
      if (entry.key === this.aim) best = betterGoal(node, best)
      else this.expand(entry)
    }
    return this.finish(best)
  }

  private finish(best: RouteNode<Action> | undefined): Result<Action> {
    if (best && (!best.used || !this.grid.outOfWork?.())) return { steps: routeTo(best), reaches: true }
    const walk = this.nearest(this.walked)
    const flight = this.grid.outOfWork?.() ? undefined : this.nearest(this.flew)
    const end = flight && this.distanceTo(flight) < this.distanceTo(walk) ? flight : walk
    return { steps: routeTo(end), reaches: end !== undefined && key(end.cell) === this.aim }
  }

  private nearest(nodes: ReadonlyMap<string, RouteNode<Action>>): RouteNode<Action> | undefined {
    const cell = nearestOf(this.grid, Array.from(nodes.values(), (node) => node.cell), this.goal)
    return cell ? nodes.get(key(cell)) : undefined
  }

  private distanceTo(node: RouteNode<Action> | undefined): number {
    if (!node) return Infinity
    const center = this.grid.cellCenter(node.cell)
    return center ? squaredDistance(center, this.goal.point) + (this.goal.verticalCost?.(node.cell) ?? 0) : Infinity
  }

  private expand(entry: RouteEntry<Action>): void {
    const { ring, node } = entry
    if (ring !== 0) return this.expandRing(entry)
    for (const cell of neighbors(this.grid, node.cell)) {
      this.offer({ cell, previous: node, used: node.used, cost: node.cost + planarCost(cell, node.cell) })
    }
    const rings = this.grid.outOfWork?.() ? undefined : this.edges(node.cell)
    if (rings && rings.maxRing > 0) this.enqueue(node, 1, rings)
  }

  private expandRing({ node, ring, rings }: RouteEntry<Action>): void {
    if (!rings) return
    for (const { cell, action } of rings.atRing(ring)) {
      if (this.grid.outOfWork?.()) return
      this.offer({ cell, action, previous: node, used: true, cost: node.cost + planarCost(cell, node.cell) })
    }
    if (ring < rings.maxRing && !this.grid.outOfWork?.()) this.enqueue(node, ring + 1, rings)
  }

  private scores({ used }: RouteNode<Action>): Map<string, RouteNode<Action>> { return used ? this.flew : this.walked }

  private offer(node: RouteNode<Action>): void {
    const scores = this.scores(node)
    const k = key(node.cell)
    if (node.cost >= (scores.get(k)?.cost ?? Infinity) - COST_SLACK) return
    scores.set(k, node)
    this.enqueue(node, 0)
  }

  private enqueue(node: RouteNode<Action>, ring: number, rings?: ManeuverRings<Action>): void {
    const { cell, cost } = node
    const toGoal = this.goal.cell ? planarCost(cell, this.goal.cell) : 0
    // An unvisited ring is at least `ring` units away; a route via it still
    // costs at least the direct Euclidean distance to the goal.
    this.open.push({ cell, key: key(cell), node, ring, rings, f: cost + Math.max(toGoal, ring), order: this.order++ })
  }
}

function betterGoal<Action>(node: RouteNode<Action>, best: RouteNode<Action> | undefined): RouteNode<Action> {
  if (!best || node.cost < best.cost - COST_SLACK) return node
  return !node.used && best.used && node.cost <= best.cost + COST_SLACK ? node : best
}

function routeTo<Action>(end: RouteNode<Action> | undefined): ManeuverStep<Action>[] {
  const steps: ManeuverStep<Action>[] = []
  for (let node = end; node?.previous; node = node.previous) steps.push({ cell: node.cell, action: node.action })
  return steps.reverse()
}
