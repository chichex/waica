// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module, as navigation-grid.test.ts does.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Game, Solid, Tilemap } from '@waica/engine'
import { buildNavigationGrid, type GridPoint, type NavigationGrid } from './navigation-grid'
import { planPath } from './pathfinding'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

function makeGame(): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  return new Game({ canvas })
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * A 5×5 map of tile 0 whose row 2 is tile 1, one-way, from column `from` on:
 * with `from` 0 it spans the map, with 1 it leaves a gap at column 0.
 */
function bandedMap(from: number): Game {
  const game = makeGame()
  const cells = Array.from({ length: 25 }, (_, index) => (Math.floor(index / 5) === 2 && index % 5 >= from ? 1 : 0))
  game.spawn('Ground').add(Tilemap, { mapWidth: 5, mapHeight: 5, cellSize: 1, cells, oneWayTiles: [1] })
  return game
}

const center = (column: number, row: number): GridPoint => ({ x: column + 0.5, y: row + 0.5 })
const cellsOf = (grid: NavigationGrid, from: GridPoint, to: GridPoint) =>
  planPath(grid, from, to)?.cells.map(({ column, row }) => [column, row])

describe('buildNavigationGrid with One-way Solids (issue #342)', () => {
  it('counts a one-way cell as walkable, a step down into it from outside as stopped, and every other step as open', () => {
    const game = bandedMap(0)
    const grid = buildNavigationGrid(game, [center(2, 4)])
    const step = (from: [number, number], to: [number, number]): boolean | undefined =>
      grid.canStep?.({ column: from[0], row: from[1] }, { column: to[0], row: to[1] })

    expect(grid.isWalkable({ column: 2, row: 2 })).toBe(true)
    expect(step([2, 3], [2, 2])).toBe(false)
    expect(step([1, 3], [2, 2])).toBe(false)
    expect(step([2, 1], [2, 2])).toBe(true)
    expect(step([1, 2], [2, 2])).toBe(true)
    expect(step([2, 2], [2, 1])).toBe(true)
    game.dispose()
  })

})

describe('planPath over One-way Solids (issue #342)', () => {
  it('plans up through a one-way band, and never down through it', () => {
    const game = bandedMap(0)
    const grid = buildNavigationGrid(game, [center(2, 0), center(2, 4)])

    expect(cellsOf(grid, center(2, 0), center(2, 4))).toEqual([[2, 1], [2, 2], [2, 3], [2, 4]])
    const down = planPath(grid, center(2, 4), center(2, 0))
    expect(down?.targetCell).toEqual({ column: 2, row: 3 })
    game.dispose()
  })

  it('plans down around a one-way band through its gap', () => {
    const game = bandedMap(1)
    const grid = buildNavigationGrid(game, [center(2, 4), center(2, 0)])
    const path = planPath(grid, center(2, 4), center(2, 0))

    expect(path?.targetCell).toEqual({ column: 2, row: 0 })
    expect(path?.cells).toContainEqual({ column: 0, row: 2 })
    expect(path?.cells.some(({ column, row }) => row === 2 && column > 0)).toBe(false)
    game.dispose()
  })

})

describe('buildNavigationGrid with entity One-way Solids (issue #342)', () => {
  it('reads a one-way entity Solid the same way, with no Tilemap', () => {
    const game = makeGame()
    game.spawn('Ledge').add(Solid, { width: 0.8, height: 0.8, oneWay: true })
    const grid = buildNavigationGrid(game, [{ x: 0, y: 2 }, { x: 0, y: -2 }])
    const at = (point: GridPoint) => grid.cellAt(point)
    const ledge = at({ x: 0, y: 0 })
    const above = at({ x: 0, y: 1 })
    const below = at({ x: 0, y: -1 })
    if (!ledge || !above || !below) throw new Error('the grid must cover the ledge and both sides of it')

    expect(grid.isWalkable(ledge)).toBe(true)
    expect(grid.canStep?.(above, ledge)).toBe(false)
    expect(grid.canStep?.(below, ledge)).toBe(true)
    game.dispose()
  })

  it('has no step rule when the scene has no One-way Solid', () => {
    const game = makeGame()
    game.spawn('Rock').add(Solid, { width: 0.8, height: 0.8 })

    expect('canStep' in buildNavigationGrid(game, [{ x: 2, y: 2 }])).toBe(false)
    game.dispose()
  })
})
