import { tallTileHeights, type TallTile } from '@waica/engine'

/** One `tile:height` pair, or a bare tile one cell tall. */
const PAIR = /^(\d+)\s*(?::\s*(\d+))?$/

/** The Tall Tiles a Tilemap's props draw, tile → height, exactly as the runtime reads them. */
export function tallHeightsOf(props: Record<string, unknown>): Map<number, number> {
  return tallTileHeights(props.tallTiles)
}

/** The inspector's text for `tallTiles`: `tile:height` pairs, the ones the runtime draws. */
export function formatTallTiles(tallTiles: unknown): string {
  return [...tallTileHeights(tallTiles)].map(([tile, height]) => `${tile}:${height}`).join(', ')
}

/**
 * The `tallTiles` an inspector text commits: comma-separated `tile:height`
 * pairs (a bare tile is one cell tall). A part that is not a whole tile with a
 * whole height from 1 is dropped, and so is a repeat of a tile.
 */
export function parseTallTiles(text: string): TallTile[] {
  const parsed: TallTile[] = []
  for (const part of text.split(',')) {
    const match = PAIR.exec(part.trim())
    if (!match) continue
    const tile = Number(match[1])
    const height = match[2] === undefined ? 1 : Number(match[2])
    if (height < 1 || parsed.some((entry) => entry.tile === tile)) continue
    parsed.push({ tile, height })
  }
  return parsed
}
