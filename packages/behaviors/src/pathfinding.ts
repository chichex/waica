import type { GridCell, GridPoint, NavigationGrid } from './navigation-grid.js'

/** 8-way neighborhood; the first four are cardinal, the last four diagonal. */
const NEIGHBORS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
]

export function key(cell: GridCell): string {
  return cell.layer ? `${cell.column},${cell.row},${cell.layer}` : `${cell.column},${cell.row}`
}

/** Whether a mover may walk from `cell` onto its walkable neighbor `next` (the grid's step rule, if it has one). */
function enters(grid: NavigationGrid, cell: GridCell, next: GridCell): boolean {
  return grid.isWalkable(next) && (grid.canStep?.(cell, next) ?? true)
}

/**
 * Whether a mover may walk from `cell` onto `next`, one of its eight
 * neighbors, as A* moves: onto a walkable cell, corner-cutting forbidden (a
 * diagonal step needs both cardinal cells beside it walkable too, CA-3) and,
 * on a grid with a step rule, each of them reachable from `cell` (issue #208).
 */
export function walksOnto(grid: NavigationGrid, cell: GridCell, next: GridCell): boolean {
  if (!enters(grid, cell, next)) return false
  if (next.column === cell.column || next.row === cell.row) return true
  return entersColumn(grid, cell, { column: next.column, row: cell.row }) && entersColumn(grid, cell, { column: cell.column, row: next.row })
}

function entersColumn(grid: NavigationGrid, from: GridCell, column: GridCell): boolean {
  return grid.levelsAt ? grid.levelsAt(column).some((next) => enters(grid, from, next)) : enters(grid, from, column)
}

/** The neighbors of a cell a mover may walk onto, in NEIGHBORS order. */
export function neighbors(grid: NavigationGrid, cell: GridCell): GridCell[] {
  const columns = NEIGHBORS.map(([dc, dr]) => ({ column: cell.column + dc, row: cell.row + dr }))
  const candidates = grid.levelsAt ? columns.flatMap((column) => grid.levelsAt?.(column) ?? []) : columns
  return candidates.filter((next) => walksOnto(grid, cell, next))
}

function stepCost(dc: number, dr: number): number {
  return dc !== 0 && dr !== 0 ? Math.SQRT2 : 1
}

/** The best known cost of a cell A* has already scored (every open or current cell has one). */
function scoreOf(gScore: ReadonlyMap<string, number>, cellKey: string): number {
  const score = gScore.get(cellKey)
  if (score === undefined) throw new Error(`A* has no score for cell ${cellKey}`)
  return score
}

/** Octile distance: admissible heuristic for 8-way movement with unit/√2 costs. */
function octile(a: GridCell, b: GridCell): number {
  const dx = Math.abs(a.column - b.column)
  const dy = Math.abs(a.row - b.row)
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
}

/**
 * Every cell reachable from `start` under the same 8-way, corner-cut-forbidden
 * adjacency A* uses — a flood fill, cheapest way to answer "is X reachable"
 * and to enumerate candidates for the nearest-reachable fallback (CA-3).
 */
export function reachableCells(grid: NavigationGrid, start: GridCell): GridCell[] {
  if (!grid.isWalkable(start)) return []
  const visited = new Map<string, GridCell>([[key(start), start]])
  const queue: GridCell[] = [start]
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const next of neighbors(grid, current)) {
      const k = key(next)
      if (visited.has(k)) continue
      visited.set(k, next)
      queue.push(next)
    }
  }
  return [...visited.values()]
}

/** A cell waiting in A*'s open list, with its f score and when it first entered the list. */
export interface OpenEntry {
  cell: GridCell
  key: string
  f: number
  order: number
}

const before = (a: OpenEntry, b: OpenEntry): boolean => a.f < b.f || (a.f === b.f && a.order < b.order)

/**
 * A*'s open list as a binary heap: it hands out the lowest f first, and of
 * equal f the cell that entered the list first, the order a scan of the list
 * in insertion order picks them (issue #208: a scan costs as much as the list
 * at every pick, and a search that fails picks every reachable cell).
 */
export class OpenList<Entry extends OpenEntry = OpenEntry> {
  private readonly heap: Entry[] = []

  push(entry: Entry): void {
    const heap = this.heap
    heap.push(entry)
    let index = heap.length - 1
    while (index > 0) {
      const parent = (index - 1) >> 1
      const above = heap[parent]
      if (!above || !before(entry, above)) break
      heap[index] = above
      index = parent
    }
    heap[index] = entry
  }

  pending(): readonly Entry[] { return this.heap }

  pop(): Entry | undefined {
    const heap = this.heap
    const top = heap[0]
    const last = heap.pop()
    if (!top || !last || heap.length === 0) return top
    let index = 0
    for (;;) {
      const left = 2 * index + 1
      const child = left + 1 < heap.length && before(heap[left + 1] ?? last, heap[left] ?? last) ? left + 1 : left
      const below = heap[child]
      if (!below || !before(below, last)) break
      heap[index] = below
      index = child
    }
    heap[index] = last
    return top
  }
}

/** A*'s result and the verified nodes available for the nearest-reachable fallback. */
interface Search {
  found: boolean
  cameFrom: ReadonlyMap<string, GridCell>
  reached: ReadonlyMap<string, GridCell>
}

/**
 * A* from `start` toward `goal`, 8-way with corner-cutting forbidden (CA-3).
 * Without a goal it takes every reachable cell, nearest first. A cell is
 * taken once: the octile heuristic never overestimates a step, so its first
 * cost is its cheapest.
 */
function search(grid: NavigationGrid, start: GridCell, goal: GridCell | null): Search {
  const goalKey = goal ? key(goal) : null
  const startKey = key(start)
  const gScore = new Map<string, number>([[startKey, 0]])
  const entered = new Map<string, number>()
  const cameFrom = new Map<string, GridCell>()
  const closed = new Map<string, GridCell>()
  const open = new OpenList()
  const enqueue = (cell: GridCell, cellKey: string, g: number): void => {
    const order = entered.get(cellKey) ?? entered.size
    entered.set(cellKey, order)
    open.push({ cell, key: cellKey, f: g + (goal ? octile(cell, goal) : 0), order })
  }
  const expand = ({ cell, key: currentKey }: OpenEntry): void => {
    const currentG = scoreOf(gScore, currentKey)
    for (const next of neighbors(grid, cell)) {
      const nextKey = key(next)
      if (closed.has(nextKey)) continue
      const tentativeG = currentG + stepCost(next.column - cell.column, next.row - cell.row)
      if (tentativeG < (gScore.get(nextKey) ?? Infinity)) {
        cameFrom.set(nextKey, cell)
        gScore.set(nextKey, tentativeG)
        enqueue(next, nextKey, tentativeG)
      }
    }
  }
  enqueue(start, startKey, 0)
  for (let entry = open.pop(); entry; entry = open.pop()) {
    // A cell whose cost dropped while it waited is in the list twice: the cheaper entry comes out first.
    if (closed.has(entry.key)) continue
    if (entry.key === goalKey) return { found: true, cameFrom, reached: closed }
    closed.set(entry.key, entry.cell)
    if (grid.outOfWork?.()) break
    expand(entry)
  }
  // On budget exhaustion the open list still has verified walks. It is
  // ordered by A* cost, not by proximity to the goal; consider all of it.
  for (const { key, cell } of open.pending()) if (!closed.has(key)) closed.set(key, cell)
  return { found: false, cameFrom, reached: closed }
}

/** The cells a search walked from (excluding) its start to (including) `end`. */
function tracedTo(cameFrom: ReadonlyMap<string, GridCell>, end: GridCell): GridCell[] {
  const path: GridCell[] = []
  for (let cell: GridCell | undefined = end; cell; cell = cameFrom.get(key(cell))) path.unshift(cell)
  path.shift() // drop the start cell — the mover is already there.
  return path
}

/**
 * A* over the Navigation Grid, 8-way with corner-cutting forbidden (CA-3).
 * Returns the cell path from (excluding) `start` to (including) `goal`, or
 * null when `goal` isn't reachable from `start` under this adjacency.
 */
export function findPath(grid: NavigationGrid, start: GridCell, goal: GridCell): GridCell[] | null {
  if (!grid.isWalkable(start) || !grid.isWalkable(goal)) return null
  const { found, cameFrom } = search(grid, start, goal)
  return found ? tracedTo(cameFrom, goal) : null
}

/** Where a walk heads: a point, and the cell it walks into to get there (null when it has none to walk into). */
export interface WalkGoal {
  cell: GridCell | null
  point: GridPoint
  /** Additional squared distance off the ground plane, when comparing floors. */
  verticalCost?: (cell: GridCell) => number
}

/**
 * The cheapest walk from `start` to the goal's cell (`reaches`), or, with
 * that out of reach or null, to the reachable cell nearest the goal's point
 * (issue #208): what `findPath`, `nearestReachableCell` and `findPath` again
 * find in one search. If the grid runs out of work, consider all cells with
 * verified walks, even those not yet expanded. Empty and not reaching when
 * `start` is not walkable.
 */
export function walkToward(grid: NavigationGrid, start: GridCell, goal: WalkGoal): { cells: GridCell[]; reaches: boolean } {
  if (!grid.isWalkable(start)) return { cells: [], reaches: false }
  const aim = goal.cell && grid.isWalkable(goal.cell) ? goal.cell : null
  const { found, cameFrom, reached } = search(grid, start, aim)
  if (found && aim) return { cells: tracedTo(cameFrom, aim), reaches: true }
  const nearest = nearestOf(grid, reached.values(), goal)
  return { cells: nearest ? tracedTo(cameFrom, nearest) : [], reaches: false }
}

export function squaredDistance(a: GridPoint, b: GridPoint): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return dx * dx + dy * dy
}

/** Of `cells`, the one whose center is nearest the logical point `to`; ties keep the lowest row then column, for determinism. */
export function nearestOf(grid: NavigationGrid, cells: Iterable<GridCell>, { point, verticalCost }: Omit<WalkGoal, 'cell'>): GridCell | null {
  let best: GridCell | null = null
  let bestDistance = Infinity
  for (const cell of cells) {
    const center = grid.cellCenter(cell)
    if (!center) continue
    const distance = squaredDistance(center, point) + (verticalCost?.(cell) ?? 0)
    if (distance < bestDistance || (distance === bestDistance && best && earlierCell(cell, best))) {
      best = cell
      bestDistance = distance
    }
  }
  return best
}

function earlierCell(a: GridCell, b: GridCell): boolean {
  return a.row < b.row || (a.row === b.row && a.column < b.column)
}

/**
 * The reachable-from-`start` cell whose center is nearest the logical point
 * `to` — the CA-3 fallback for an unreachable or out-of-grid destination.
 * Ties keep the lowest row then column, for determinism.
 */
export function nearestReachableCell(
  grid: NavigationGrid,
  start: GridCell,
  to: GridPoint,
): GridCell | null {
  return nearestOf(grid, reachableCells(grid, start), { point: to })
}

export interface PlannedPath {
  /** Cells from (excluding) the start to (including) the resolved target. */
  cells: GridCell[]
  /** The resolved target cell — the clicked cell if reachable, else nearest reachable. */
  targetCell: GridCell
  /** Logical center of the resolved target cell. */
  target: GridPoint
}

/**
 * Plans a route from a logical point to a logical destination over a fresh
 * Navigation Grid (CA-2/CA-3): an unreachable or out-of-grid destination
 * resolves to the nearest reachable cell to the clicked point, and the path
 * always ends there. Null only when the mover's own position isn't walkable
 * (should not happen for an entity already standing in the scene).
 */
export function planPath(grid: NavigationGrid, from: GridPoint, to: GridPoint): PlannedPath | null {
  const startCell = grid.cellAt(from)
  if (!startCell || !grid.isWalkable(startCell)) return null
  const rawTargetCell = grid.cellAt(to)
  const directPath = rawTargetCell ? findPath(grid, startCell, rawTargetCell) : null

  let targetCell: GridCell | null
  let cells: GridCell[]
  if (rawTargetCell && directPath !== null) {
    targetCell = rawTargetCell
    cells = directPath
  } else {
    targetCell = nearestReachableCell(grid, startCell, to)
    if (!targetCell) return null
    cells = findPath(grid, startCell, targetCell) ?? []
  }
  const target = grid.cellCenter(targetCell)
  if (!target) return null
  return { cells, targetCell, target }
}
