import {
  aabbOverlap,
  cellAt as gridCellAt,
  cellBounds as gridCellBounds,
  sceneSolids,
  Tilemap,
  type Entity,
  type Game,
  type Solid,
  type TilemapGridSpec,
} from '@waica/engine'

export interface GridCell {
  column: number
  row: number
  /** Distinguishes the additional supports of a 3D cell; absent on its first floor and in 2D. */
  layer?: number
}

export interface GridPoint {
  x: number
  y: number
}

/** How far past the covered points/Solids an authorless (Tilemap-less) grid extends. */
const AABB_MARGIN_CELLS = 1

/**
 * Transient lattice of walkable 1×1 logical cells, rasterized from a scene's
 * Solids — Tilemap-derived and entity-authored alike (CA-2). Aligned to the
 * first Tilemap found when one exists; otherwise covers the AABB of the
 * supplied points (player + destination, typically) and every Solid, plus a
 * margin. A One-way Solid blocks no cell: it only stops a step down into it
 * (issue #342). Always derived fresh — never authored, never cached across
 * plans.
 */
export interface NavigationGrid {
  readonly spec: TilemapGridSpec
  readonly columns: number
  readonly rows: number
  isWalkable(cell: GridCell): boolean
  /** The cell containing a logical point, or null outside the grid. */
  cellAt(point: GridPoint): GridCell | null
  /** The logical center of a cell; null for a cell outside the grid. */
  cellCenter(cell: GridCell): GridPoint | null
  /**
   * Whether a mover may step between two neighboring walkable cells; absent,
   * any two may. A 3D grid's height rule (issue #208); a 2D grid's One-way
   * Solids (issue #342), which stop a step down into them from outside them.
   */
  canStep?(from: GridCell, to: GridCell): boolean
  /** The nodes at these coordinates when a column can have multiple supports. */
  levelsAt?(cell: GridCell): readonly GridCell[]
  /** A 3D plan may stop with the best point reached when its terrain query runs out. */
  outOfWork?(): boolean
}

function findTilemap(game: Game): Tilemap | undefined {
  for (const entity of game.entities) {
    const tilemap = entity.get(Tilemap)
    if (tilemap) return tilemap
  }
  return undefined
}

function tilemapSpec(tilemap: Tilemap): TilemapGridSpec {
  return {
    mapWidth: tilemap.mapWidth,
    mapHeight: tilemap.mapHeight,
    cellSize: tilemap.cellSize,
    originX: tilemap.entity.position.x,
    originY: tilemap.entity.position.y,
  }
}

/** AABB of every supplied point plus every Solid's bounds, +1 cell margin. */
function aabbSpec(game: Game, points: readonly GridPoint[], except?: Entity): TilemapGridSpec {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const consider = (x: number, y: number): void => {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  for (const point of points) consider(point.x, point.y)
  for (const solid of sceneSolids(game, except)) {
    consider(solid.left, solid.top)
    consider(solid.right, solid.bottom)
  }
  if (!Number.isFinite(minX)) {
    minX = 0
    minY = 0
    maxX = 0
    maxY = 0
  }
  const originX = Math.floor(minX) - AABB_MARGIN_CELLS
  const originY = Math.floor(minY) - AABB_MARGIN_CELLS
  const mapWidth = Math.max(1, Math.ceil(maxX) + AABB_MARGIN_CELLS - originX)
  const mapHeight = Math.max(1, Math.ceil(maxY) + AABB_MARGIN_CELLS - originY)
  return { mapWidth, mapHeight, cellSize: 1, originX, originY }
}

/** What rasterizing the Solids leaves: the cells a Solid blocks, and the One-way Solids (by index) over each other cell. */
interface Raster {
  blocked: Uint8Array
  oneWayOver: (number[] | undefined)[]
}

/** Whether a Solid's bounds overlap a cell of `size` centered at `center`. */
function covers(center: GridPoint, size: number, solid: Solid): boolean {
  const solidCx = (solid.left + solid.right) / 2
  const solidCy = (solid.top + solid.bottom) / 2
  const solidW = solid.right - solid.left
  const solidH = solid.top - solid.bottom
  return aabbOverlap(center.x, center.y, size, size, solidCx, solidCy, solidW, solidH)
}

/** What covers a cell: 'blocked' when a Solid that is not one-way does, else the One-way Solids over it, by index. */
function coverOf(spec: TilemapGridSpec, solids: readonly Solid[], cell: GridCell): number[] | 'blocked' {
  const bounds = gridCellBounds(spec, cell.column, cell.row)
  const over: number[] = []
  if (!bounds) return over
  const center = { x: bounds.centerX, y: bounds.centerY }
  for (const [index, solid] of solids.entries()) {
    if (!covers(center, spec.cellSize, solid)) continue
    if (!solid.oneWay) return 'blocked'
    over.push(index)
  }
  return over
}

/** Marks each cell a Solid that is not one-way covers as blocked, and lists the One-way Solids over the rest. */
function rasterize(spec: TilemapGridSpec, solids: readonly Solid[]): Raster {
  const columns = Math.max(0, Math.floor(spec.mapWidth))
  const rows = Math.max(0, Math.floor(spec.mapHeight))
  const blocked = new Uint8Array(columns * rows)
  const oneWayOver: (number[] | undefined)[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const cover = coverOf(spec, solids, { column, row })
      if (cover === 'blocked') blocked[row * columns + column] = 1
      else if (cover.length > 0) oneWayOver[row * columns + column] = cover
    }
  }
  return { blocked, oneWayOver }
}

/**
 * The solver's One-way rule, cell to cell (ADR 0036): a step up or sideways
 * always passes, and a step down is stopped by a One-way Solid over the cell
 * it enters that is not over the cell it leaves.
 */
function oneWayStep({ oneWayOver }: Raster, columns: number) {
  return (from: GridCell, to: GridCell): boolean => {
    if (to.row >= from.row) return true
    const inside = oneWayOver[from.row * columns + from.column] ?? []
    return (oneWayOver[to.row * columns + to.column] ?? []).every((solid) => inside.includes(solid))
  }
}

/**
 * Rasterizes the live scene into a Navigation Grid (CA-2). `points` seeds
 * the AABB fallback when no Tilemap is present (topdown) — pass at least
 * the mover's position and the click/target point. `except` (typically the
 * mover's own entity) is excluded from the blocking Solids, mirroring
 * sceneSolids' own contract.
 */
export function buildNavigationGrid(
  game: Game,
  points: readonly GridPoint[],
  except?: Entity,
): NavigationGrid {
  const tilemap = findTilemap(game)
  const spec = tilemap ? tilemapSpec(tilemap) : aabbSpec(game, points, except)
  const columns = Math.max(0, Math.floor(spec.mapWidth))
  const rows = Math.max(0, Math.floor(spec.mapHeight))
  const solids = sceneSolids(game, except)
  const raster = rasterize(spec, solids)
  const { blocked } = raster
  return {
    spec,
    columns,
    rows,
    ...(solids.some((solid) => solid.oneWay) ? { canStep: oneWayStep(raster, columns) } : {}),
    isWalkable(cell) {
      if (cell.column < 0 || cell.row < 0 || cell.column >= columns || cell.row >= rows) return false
      return blocked[cell.row * columns + cell.column] === 0
    },
    cellAt(point) {
      const cell = gridCellAt(spec, point.x, point.y)
      return cell ? { column: cell.column, row: cell.row } : null
    },
    cellCenter(cell) {
      const bounds = gridCellBounds(spec, cell.column, cell.row)
      return bounds ? { x: bounds.centerX, y: bounds.centerY } : null
    },
  }
}
