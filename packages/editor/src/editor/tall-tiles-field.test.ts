import { describe, expect, it } from 'vitest'
import { formatTallTiles, parseTallTiles, tallHeightsOf } from './tall-tiles-field'

describe('the tall tiles field', () => {
  it('writes each Tall Tile as tile:height', () => {
    expect(formatTallTiles([{ tile: 5, height: 2 }, { tile: 9, height: 1 }])).toBe('5:2, 9:1')
    expect(formatTallTiles(undefined)).toBe('')
    expect(formatTallTiles([{ tile: 5 }, 'x', { tile: 6, height: 3 }])).toBe('6:3')
  })

  it('reads tile:height pairs, a bare tile as one cell tall, and keeps the first of a repeated tile', () => {
    expect(parseTallTiles('5:2, 9, 7 : 3, 5:4')).toEqual([
      { tile: 5, height: 2 },
      { tile: 9, height: 1 },
      { tile: 7, height: 3 },
    ])
  })

  it('drops what is not a whole tile from 0 with a whole height from 1', () => {
    expect(parseTallTiles('')).toEqual([])
    expect(parseTallTiles('a, -1:2, 3:0, 2.5:2, 4:1.5, 6:2:1, 8:2')).toEqual([{ tile: 8, height: 2 }])
  })

  it('maps each well-formed Tall Tile to its height for the brush', () => {
    expect(tallHeightsOf({ tallTiles: [{ tile: 1, height: 2 }, { tile: 1, height: 3 }, { tile: -2, height: 1 }] })).toEqual(
      new Map([[1, 2]]),
    )
    expect(tallHeightsOf({})).toEqual(new Map())
  })
})
