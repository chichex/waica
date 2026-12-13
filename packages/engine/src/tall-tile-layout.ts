import { projectIsometric } from './projection.js'

/**
 * A tile of a Tilemap's tileset that stands up out of the map (ADR 0041).
 * `tile` is the sheet cell painted into the map, its base; the `height − 1`
 * cells above it in its sheet column are drawn stacked on top of it.
 */
export interface TallTile {
  tile: number
  height: number
}

/** One quad of a painted Tall Tile: a sheet cell, centred and sized in the Tilemap node's render space. */
export interface TallTileQuad {
  sheetTile: number
  x: number
  y: number
  width: number
  height: number
}

/** A Tall Tile painted into one map cell: the Y it sorts by and its quads, base first. */
export interface TallTilePlacement {
  cell: number
  anchorY: number
  quads: TallTileQuad[]
}

/** What placing a Tilemap's Tall Tiles reads of it. */
export interface TallTileLayout {
  mapWidth: number
  mapHeight: number
  cellSize: number
  cells: readonly number[]
  /** The sheet's columns: the cell above sheet tile `t` is `t − cols`. */
  cols: number
  isometric: boolean
}

const isWhole = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min

function isTallTile(value: unknown): value is TallTile {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Partial<Record<keyof TallTile, unknown>>
  return isWhole(entry.tile, 0) && isWhole(entry.height, 1)
}

/**
 * The authored Tall Tiles a Tilemap draws, tile → height. An entry that is
 * not `{ tile, height }` with whole numbers (tile from 0, height from 1) is
 * skipped, and so is a repeat of a tile; `validate_project` reports both.
 */
export function tallTileHeights(tallTiles: unknown): Map<number, number> {
  const heights = new Map<number, number>()
  if (!Array.isArray(tallTiles)) return heights
  for (const entry of tallTiles as unknown[]) {
    if (isTallTile(entry) && !heights.has(entry.tile)) heights.set(entry.tile, entry.height)
  }
  return heights
}

/** The centre of a cell in the render space of the Tilemap's Grid Frame (ADR 0064): projected on the isometric grid. */
function cellCenter(layout: TallTileLayout, column: number, row: number): { x: number; y: number } {
  const x = (column + 0.5) * layout.cellSize
  const y = (row + 0.5) * layout.cellSize
  return layout.isometric ? projectIsometric(x, y) : { x, y }
}

/**
 * Every Tall Tile painted in the map, row-major. Each is anchored at its
 * cell's centre, where an entity standing on that cell sorts, and draws one
 * quad per sheet cell: the flat tile's quad (the cell, or on the isometric
 * grid its diamond's 2:1 box), moved up a quad height per cell of the stack.
 * Cells the stack would take from above the sheet's top row draw nothing.
 */
export function tallTilePlacements(layout: TallTileLayout, heights: ReadonlyMap<number, number>): TallTilePlacement[] {
  const width = Math.max(0, Math.floor(layout.mapWidth))
  const height = Math.max(0, Math.floor(layout.mapHeight))
  const size = layout.cellSize
  if (heights.size === 0 || !Number.isFinite(size) || size <= 0) return []
  const cols = Math.max(1, Math.floor(layout.cols))
  const quadWidth = layout.isometric ? 2 * size : size
  const placements: TallTilePlacement[] = []
  for (let cell = 0; cell < width * height; cell++) {
    const tile = layout.cells[cell] ?? -1
    const stack = heights.get(tile)
    if (stack === undefined) continue
    const center = cellCenter(layout, cell % width, Math.floor(cell / width))
    const quads: TallTileQuad[] = []
    for (let level = 0; level < stack && tile - level * cols >= 0; level++) {
      quads.push({ sheetTile: tile - level * cols, x: center.x, y: center.y + level * size, width: quadWidth, height: size })
    }
    placements.push({ cell, anchorY: center.y, quads })
  }
  return placements
}

const shown = (value: unknown): string => JSON.stringify(value) ?? String(value)

/** One entry read on its own: the Tall Tile it declares, or what is wrong with it. */
function readEntry(entry: unknown, index: number): TallTile | string {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return `tallTiles[${index}] must be { tile, height }; got ${shown(entry)}.`
  }
  const { tile, height } = entry as Partial<Record<keyof TallTile, unknown>>
  if (!isWhole(tile, 0)) return `tallTiles[${index}].tile must be a whole number from 0; got ${shown(tile)}.`
  if (!isWhole(height, 1)) return `tallTiles[${index}].height must be a whole number from 1; got ${shown(height)}.`
  return { tile, height }
}

/** What is wrong with a well-formed entry against the sheet it slices. */
function sheetProblem(entry: TallTile, index: number, sheet: { cols: number; rows: number }): string | null {
  const cols = Math.max(1, Math.floor(sheet.cols))
  const rows = Math.max(1, Math.floor(sheet.rows))
  if (entry.tile >= cols * rows) {
    return `tallTiles[${index}].tile ${entry.tile} is outside the ${cols}×${rows} tileset (tiles 0 to ${cols * rows - 1}).`
  }
  const row = Math.floor(entry.tile / cols)
  if (entry.height <= row + 1) return null
  return `tallTiles[${index}].height ${entry.height} stacks above the tileset: tile ${entry.tile} is on row ${row}, so its height can be at most ${row + 1}.`
}

/**
 * Why authored `tallTiles` would not draw as written, one message per
 * problem: not a list, an entry that is not `{ tile, height }` with whole
 * numbers, a repeated tile and, when the sheet's `cols` and `rows` are known,
 * a tile outside the sheet or a stack taller than the rows above it.
 */
export function tallTileProblems(tallTiles: unknown, sheet?: { cols: number; rows: number }): string[] {
  if (tallTiles === undefined) return []
  if (!Array.isArray(tallTiles)) return [`tallTiles must be a list of { tile, height }; got ${shown(tallTiles)}.`]
  const problems: string[] = []
  const seen = new Set<number>()
  for (const [index, entry] of (tallTiles as unknown[]).entries()) {
    const read = readEntry(entry, index)
    if (typeof read === 'string') {
      problems.push(read)
      continue
    }
    if (seen.has(read.tile)) {
      problems.push(`tallTiles[${index}] repeats tile ${read.tile}; only its first entry is drawn.`)
      continue
    }
    seen.add(read.tile)
    const outside = sheet ? sheetProblem(read, index, sheet) : null
    if (outside !== null) problems.push(outside)
  }
  return problems
}
