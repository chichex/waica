import { describe, expect, it } from 'vitest'
import { tallTileHeights, tallTilePlacements, tallTileProblems, type TallTileLayout } from './tall-tile-layout'

const TOP_DOWN: TallTileLayout = { mapWidth: 3, mapHeight: 2, cellSize: 1, cells: [], cols: 4, isometric: false }

describe('tallTileHeights', () => {
  it('maps each Tall Tile to its height', () => {
    expect(tallTileHeights([{ tile: 5, height: 2 }, { tile: 7, height: 1 }])).toEqual(new Map([[5, 2], [7, 1]]))
  })

  it('skips what it cannot draw, keeping the first entry of a repeated tile', () => {
    const heights = tallTileHeights([
      { tile: 5, height: 2 },
      { tile: 5, height: 3 },
      { tile: -1, height: 2 },
      { tile: 1.5, height: 2 },
      { tile: 2, height: 0 },
      { tile: 3, height: 1.5 },
      { tile: '4', height: 2 },
      { tile: 6 },
      null,
      8,
    ])
    expect(heights).toEqual(new Map([[5, 2]]))
  })

  it('reads anything that is not a list as no Tall Tiles', () => {
    expect(tallTileHeights(undefined)).toEqual(new Map())
    expect(tallTileHeights({ tile: 1, height: 2 })).toEqual(new Map())
  })
})

describe('tallTilePlacements', () => {
  it('stacks a top-down Tall Tile upward from its cell, anchored at the cell centre', () => {
    // Tile 5 is column 1 of row 1 on a 4-column sheet; the cell above it in the sheet is tile 1.
    const layout = { ...TOP_DOWN, cells: [0, -1, 5, 0, 0, 0] }
    expect(tallTilePlacements(layout, new Map([[5, 2]]))).toEqual([
      {
        cell: 2,
        anchorY: 0.5,
        quads: [
          { sheetTile: 5, x: 2.5, y: 0.5, width: 1, height: 1 },
          { sheetTile: 1, x: 2.5, y: 1.5, width: 1, height: 1 },
        ],
      },
    ])
  })

  it('scales with the cell size and leaves flat tiles out', () => {
    const layout = { ...TOP_DOWN, cellSize: 2, cells: [0, 0, 0, 0, 7, 0] }
    expect(tallTilePlacements(layout, new Map([[7, 1]]))).toEqual([
      { cell: 4, anchorY: 3, quads: [{ sheetTile: 7, x: 3, y: 3, width: 2, height: 2 }] },
    ])
  })

  it('stacks an isometric Tall Tile on its diamond, anchored at the projected cell centre', () => {
    const layout = { ...TOP_DOWN, isometric: true, mapWidth: 2, mapHeight: 2, cols: 1, cells: [-1, 1, -1, -1] }
    // Cell (1, 0)'s centre (1.5, 0.5) projects to render (1, -1); its diamond's box is 2 wide, 1 tall.
    expect(tallTilePlacements(layout, new Map([[1, 2]]))).toEqual([
      {
        cell: 1,
        anchorY: -1,
        quads: [
          { sheetTile: 1, x: 1, y: -1, width: 2, height: 1 },
          { sheetTile: 0, x: 1, y: 0, width: 2, height: 1 },
        ],
      },
    ])
  })

})

describe('tallTilePlacements at the edges', () => {
  it('draws no quad for the cells a Tall Tile stacks above the top of its sheet', () => {
    const layout = { ...TOP_DOWN, cells: [5] }
    const [placement] = tallTilePlacements(layout, new Map([[5, 3]]))
    expect(placement?.quads.map((quad) => quad.sheetTile)).toEqual([5, 1])
  })

  it('places every painted Tall Tile in row-major order and none outside the map', () => {
    const layout = { ...TOP_DOWN, mapWidth: 2, mapHeight: 2, cells: [3, 3, 3, 3, 3] }
    expect(tallTilePlacements(layout, new Map([[3, 1]])).map((placement) => placement.cell)).toEqual([0, 1, 2, 3])
  })

  it('places nothing on a map with no positive cell size', () => {
    expect(tallTilePlacements({ ...TOP_DOWN, cellSize: 0, cells: [3] }, new Map([[3, 1]]))).toEqual([])
  })
})

describe('tallTileProblems', () => {
  it('accepts no Tall Tiles and well-formed ones that fit their sheet', () => {
    expect(tallTileProblems(undefined)).toEqual([])
    expect(tallTileProblems([])).toEqual([])
    expect(tallTileProblems([{ tile: 5, height: 2 }, { tile: 0, height: 1 }], { cols: 4, rows: 2 })).toEqual([])
  })

  it('names what is not a list of { tile, height }', () => {
    expect(tallTileProblems('5:2')).toEqual(['tallTiles must be a list of { tile, height }; got "5:2".'])
    expect(tallTileProblems([7, { tile: -1, height: 2 }, { tile: 2, height: 0.5 }, { tile: 3 }])).toEqual([
      'tallTiles[0] must be { tile, height }; got 7.',
      'tallTiles[1].tile must be a whole number from 0; got -1.',
      'tallTiles[2].height must be a whole number from 1; got 0.5.',
      'tallTiles[3].height must be a whole number from 1; got undefined.',
    ])
  })

  it('reports a repeated tile, whose later entries draw nothing', () => {
    expect(tallTileProblems([{ tile: 5, height: 2 }, { tile: 5, height: 3 }])).toEqual([
      'tallTiles[1] repeats tile 5; only its first entry is drawn.',
    ])
  })

  it('reports, with the sheet known, a tile outside it and a stack above its top row', () => {
    expect(tallTileProblems([{ tile: 8, height: 1 }, { tile: 5, height: 3 }], { cols: 4, rows: 2 })).toEqual([
      'tallTiles[0].tile 8 is outside the 4×2 tileset (tiles 0 to 7).',
      'tallTiles[1].height 3 stacks above the tileset: tile 5 is on row 1, so its height can be at most 2.',
    ])
  })
})
