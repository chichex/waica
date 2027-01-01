import { describe, expect, it } from 'vitest'
import { findPath, nearestReachableCell, planPath, reachableCells, walkToward } from './pathfinding'
import { walkWithManeuvers } from './pathfinding-maneuvers.js'
import type { GridCell, GridPoint, NavigationGrid } from './navigation-grid'
import { defined } from '../../engine/src/test-support'

/**
 * A NavigationGrid from ASCII rows: '#' blocked, anything else walkable.
 * Row 0 is the top row (row index increases downward, matching the array).
 */
function gridFromRows(rows: readonly string[]): NavigationGrid {
  const height = rows.length
  const width = Math.max(...rows.map((r) => r.length))
  const blocked = new Set<string>()
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c += 1) {
      if (row[c] === '#') blocked.add(`${c},${r}`)
    }
  })
  return {
    spec: { mapWidth: width, mapHeight: height, cellSize: 1, originX: 0, originY: 0 },
    columns: width,
    rows: height,
    isWalkable(cell: GridCell): boolean {
      if (cell.column < 0 || cell.row < 0 || cell.column >= width || cell.row >= height) return false
      return !blocked.has(`${cell.column},${cell.row}`)
    },
    cellAt(point: GridPoint): GridCell | null {
      const column = Math.floor(point.x)
      const row = Math.floor(point.y)
      if (column < 0 || row < 0 || column >= width || row >= height) return null
      return { column, row }
    },
    cellCenter(cell: GridCell): GridPoint | null {
      if (cell.column < 0 || cell.row < 0 || cell.column >= width || cell.row >= height) return null
      return { x: cell.column + 0.5, y: cell.row + 0.5 }
    },
  }
}

describe('findPath — A* over the Navigation Grid', () => {
  it('routes around an L-shaped wall', () => {
    const grid = gridFromRows([
      '.....',
      '.###.',
      '.#...',
      '.#.#.',
      '.....',
    ])

    const path = findPath(grid, { column: 0, row: 2 }, { column: 4, row: 2 })

    expect(path).not.toBeNull()
    // Every step must land on a walkable cell, and the path must end at the goal.
    for (const cell of defined(path)) expect(grid.isWalkable(cell)).toBe(true)
    expect(defined(path)[defined(path).length - 1]).toEqual({ column: 4, row: 2 })
    // It has to detour: a straight 4-step line is blocked by the wall.
    expect(defined(path).length).toBeGreaterThan(4)
  })

  it('returns an empty path when already at the goal', () => {
    const grid = gridFromRows(['...'])
    expect(findPath(grid, { column: 1, row: 0 }, { column: 1, row: 0 })).toEqual([])
  })

  it('returns null when the goal is not walkable', () => {
    const grid = gridFromRows(['.#.'])
    expect(findPath(grid, { column: 0, row: 0 }, { column: 1, row: 0 })).toBeNull()
  })

  it('forbids the diagonal step when both adjacent cardinals are blocked, with no route around', () => {
    // (0,0) is only diagonally adjacent to (1,1); both cardinals between them
    // — (1,0) and (0,1) — are blocked, so a corner-cutting A* would still
    // take the diagonal in one step. Without corner-cutting there is no path.
    const grid = gridFromRows(['.#', '#.'])

    const path = findPath(grid, { column: 0, row: 0 }, { column: 1, row: 1 })

    expect(path).toBeNull()
  })

  it('forbids the diagonal step when only one adjacent cardinal is blocked, forcing a detour', () => {
    const grid = gridFromRows(['.#', '..'])

    const path = findPath(grid, { column: 0, row: 0 }, { column: 1, row: 1 })

    // (1,0) is blocked, so the diagonal is forbidden even though (0,1) is
    // open — the rule requires BOTH cardinals, not just one.
    expect(path).toEqual([
      { column: 0, row: 1 },
      { column: 1, row: 1 },
    ])
  })

  it('allows the diagonal step when both adjacent cardinals are open', () => {
    const grid = gridFromRows(['..', '..'])

    const path = findPath(grid, { column: 0, row: 0 }, { column: 1, row: 1 })

    expect(path).toEqual([{ column: 1, row: 1 }])
  })
})

describe('reachableCells / nearestReachableCell', () => {
  it('enumerates every cell connected to the start, excluding walls', () => {
    const grid = gridFromRows(['.#.', '.#.', '...'])

    const reachable = reachableCells(grid, { column: 0, row: 0 })

    expect(reachable).toContainEqual({ column: 2, row: 0 }) // around via row 2
    expect(reachable).not.toContainEqual({ column: 1, row: 0 }) // the wall itself
  })

  it('resolves the nearest reachable cell to an unreachable point', () => {
    const grid = gridFromRows(['...', '###', '...'])

    // The bottom row is walled off from the top by a solid middle row.
    const nearest = nearestReachableCell(grid, { column: 1, row: 0 }, { x: 1.5, y: 2.5 })

    expect(nearest).not.toBeNull()
    expect(grid.isWalkable(defined(nearest))).toBe(true)
    // Must be on the reachable (top) side, not the walled-off bottom row.
    expect(defined(nearest).row).not.toBe(2)
  })
})

describe('walkToward — one search to the goal or as near as it gets (issue #208)', () => {
  const grid = gridFromRows([
    '.....',
    '.###.',
    '.#.#.',
    '.###.',
    '.....',
  ])
  const start = { column: 0, row: 0 }

  it('walks the path findPath walks to a goal in reach', () => {
    const goal = { column: 4, row: 4 }

    expect(walkToward(grid, start, { cell: goal, point: { x: 4.5, y: 4.5 } })).toEqual({ cells: findPath(grid, start, goal), reaches: true })
  })

  it('ends at the reachable cell nearest a goal out of reach, on the cheapest walk there', () => {
    // The walled-in cell (2, 2): the ring's cells (2, 0), (0, 2), (4, 2) and (2, 4) are all 2 from its centre; the lowest row wins.
    const walk = walkToward(grid, start, { cell: { column: 2, row: 2 }, point: { x: 2.5, y: 2.5 } })

    expect(walk.reaches).toBe(false)
    expect(walk.cells).toEqual(findPath(grid, start, defined(nearestReachableCell(grid, start, { x: 2.5, y: 2.5 }))))
    expect(walk.cells.at(-1)).toEqual({ column: 2, row: 0 })
  })

  it('considers verified neighbors still waiting in A* when work runs out', () => {
    let exhausted = false
    const budgeted = {
      ...gridFromRows(['...', '...', '...']),
      canStep: () => { exhausted = true; return true },
      outOfWork: () => exhausted,
    }

    const result = walkToward(budgeted, { column: 1, row: 1 }, {
      cell: null,
      point: { x: 2.5, y: 2.5 },
      verticalCost: (cell) => cell.column === 1 && cell.row === 2 ? 0 : 4,
    })
    expect(result).toEqual({ reaches: false, cells: [{ column: 1, row: 2 }] })
  })

  it('heads for the nearest reachable cell without a goal cell, and walks nowhere from a blocked start', () => {
    expect(walkToward(grid, start, { cell: null, point: { x: 4.9, y: 2.5 } }).cells.at(-1)).toEqual({ column: 4, row: 2 })
    expect(walkToward(grid, { column: 1, row: 1 }, { cell: { column: 4, row: 4 }, point: { x: 4.5, y: 4.5 } })).toEqual({ cells: [], reaches: false })
  })
})

describe('A* with maneuvers', () => {
  const start = { column: 0, row: 0 }
  const join = { column: 4, row: 0 }
  const goal = { cell: { column: 5, row: 0 }, point: { x: 5.5, y: 0.5 } }
  const shortcut = (cell: GridCell) => cell.column === 0 && cell.row === 0 ? {
    maxRing: 1, atRing: () => [{ cell: join, action: 'jump' }],
  } : undefined

  it('keeps the walk on a tie even when the jump discovers the shared node first', () => {
    const result = walkWithManeuvers(gridFromRows(['......']), { start, goal }, shortcut)
    expect(result.reaches).toBe(true)
    expect(result.steps.map(({ cell }) => cell.column)).toEqual([1, 2, 3, 4, 5])
    expect(result.steps.every(({ action }) => action === undefined)).toBe(true)
  })

  it('takes the jump only when the complete route is shorter than the walking detour', () => {
    const result = walkWithManeuvers(gridFromRows(['..#...', '......']), { start, goal }, shortcut)
    expect(result).toEqual({ reaches: true, steps: [{ cell: join, action: 'jump' }, { cell: goal.cell, action: undefined }] })
  })

  it.each([goal.cell, null])('can use a verified maneuver as the closest fallback (goal cell %j)', (cell) => {
    const grid = gridFromRows(['..#.#.'])
    const across = { column: 3, row: 0 }
    const result = walkWithManeuvers(grid, { start, goal: { ...goal, cell } }, (from) => from.column === 1 ? {
      maxRing: 2, atRing: (ring) => ring === 2 ? [{ cell: across, action: 'jump' }] : [],
    } : undefined)
    expect(result).toEqual({ reaches: false, steps: [{ cell: { column: 1, row: 0 }, action: undefined }, { cell: across, action: 'jump' }] })
  })

  it('keeps the best verified walk when the budget ends during transition enumeration', () => {
    let exhausted = false
    const grid = { ...gridFromRows(['..#...']), outOfWork: () => exhausted }
    const result = walkWithManeuvers(grid, { start, goal }, (cell) => cell.column === 0 ? {
      maxRing: 1,
      *atRing() {
        yield { cell: join, action: 'verified jump' }
        exhausted = true
        yield { cell: goal.cell, action: 'unfinished jump' }
      },
    } : undefined)
    expect(result).toEqual({ reaches: false, steps: [{ cell: { column: 1, row: 0 }, action: undefined }] })
  })
})

describe('planPath — click resolution (CA-3)', () => {
  it('paths straight to a reachable, walkable destination', () => {
    const grid = gridFromRows(['.....'])

    const plan = planPath(grid, { x: 0.5, y: 0.5 }, { x: 4.5, y: 0.5 })

    expect(plan).not.toBeNull()
    expect(defined(plan).targetCell).toEqual({ column: 4, row: 0 })
    expect(defined(plan).target).toEqual({ x: 4.5, y: 0.5 })
  })

  it('resolves a click on a blocked cell (e.g. water) to the nearest walkable cell', () => {
    const grid = gridFromRows(['..#..'])

    const plan = planPath(grid, { x: 0.5, y: 0.5 }, { x: 2.5, y: 0.5 })

    expect(plan).not.toBeNull()
    expect(grid.isWalkable(defined(plan).targetCell)).toBe(true)
    expect(defined(plan).targetCell).not.toEqual({ column: 2, row: 0 })
  })

  it('resolves a click outside the grid to the nearest walkable cell inside it', () => {
    const grid = gridFromRows(['...'])

    const plan = planPath(grid, { x: 0.5, y: 0.5 }, { x: 50, y: 50 })

    expect(plan).not.toBeNull()
    expect(grid.isWalkable(defined(plan).targetCell)).toBe(true)
    expect(defined(plan).targetCell.column).toBeLessThan(3)
  })

  it('returns null when the mover itself is not standing on a walkable cell', () => {
    const grid = gridFromRows(['#..'])

    const plan = planPath(grid, { x: 0.5, y: 0.5 }, { x: 2.5, y: 0.5 })

    expect(plan).toBeNull()
  })
})

describe('a grid with a step rule (issue #208)', () => {
  /** The ASCII grid, with a height per cell from its digit ('.' is 0): a mover steps between cells at most 1 apart. */
  function terraced(rows: readonly string[]): NavigationGrid {
    const heightOf = (cell: GridCell): number => Number(rows[cell.row]?.[cell.column]?.replace('.', '0') ?? 0)
    return { ...gridFromRows(rows), canStep: (from, to) => Math.abs(heightOf(from) - heightOf(to)) <= 1 }
  }

  it('climbs a terrace one level at a time instead of walking up its cliff', () => {
    const grid = terraced([
      '.....',
      '..222',
      '.1222',
    ])

    const path = defined(findPath(grid, { column: 0, row: 0 }, { column: 4, row: 2 }))

    // From the top row the 2s are a cliff; the only way up is the 1 at (1, 2).
    expect(path).toContainEqual({ column: 1, row: 2 })
    expect(path.at(-1)).toEqual({ column: 4, row: 2 })
  })

  it('offers no diagonal past a cardinal cell it cannot step onto', () => {
    const grid = terraced([
      '.2',
      '..',
    ])

    // (0,0) → (1,1) would cut past the 2 at (1,0): the path goes around through (0,1).
    expect(findPath(grid, { column: 0, row: 0 }, { column: 1, row: 1 })).toEqual([{ column: 0, row: 1 }, { column: 1, row: 1 }])
  })

  it('floods only what the rule lets a mover reach', () => {
    const grid = terraced([
      '.3',
      '..',
    ])

    expect(reachableCells(grid, { column: 0, row: 0 })).not.toContainEqual({ column: 1, row: 0 })
    expect(nearestReachableCell(grid, { column: 0, row: 0 }, { x: 1.5, y: 0.5 })).not.toEqual({ column: 1, row: 0 })
  })
})
