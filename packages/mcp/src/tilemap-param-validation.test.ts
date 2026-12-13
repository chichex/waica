import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { tilemapParamFindings } from './tilemap-param-validation.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// A Tilemap's Tall Tiles (issue #288, ADR 0041): entries the runtime skips
// or cannot stack, and a tallLayer that is not a number.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const FILE = 'src/scenes/main.scene.json'

describe('Tilemap params', () => {
  it('accepts no Tall Tiles, well-formed ones and a numeric tallLayer', () => {
    for (const props of [undefined, {}, { tallTiles: [] }, { tallTiles: [{ tile: 3, height: 2 }], tallLayer: -1 }]) {
      expect(tilemapParamFindings(props, FILE, 'Walls')).toEqual([])
    }
  })

  it('reports each Tall Tile it cannot draw as written', () => {
    const findings = tilemapParamFindings({ tallTiles: [{ tile: 3, height: 0 }, { tile: 1, height: 1 }, { tile: 1, height: 2 }] }, FILE, 'Walls')
    expect(findings.map((finding) => [finding.code, finding.ref, finding.message])).toEqual([
      ['invalid-tilemap-param', 'Walls:Tilemap.tallTiles', 'Tilemap tallTiles[0].height must be a whole number from 1; got 0.'],
      ['invalid-tilemap-param', 'Walls:Tilemap.tallTiles', 'Tilemap tallTiles[2] repeats tile 1; only its first entry is drawn.'],
    ])
    expect(tilemapParamFindings({ tallTiles: { tile: 1, height: 2 } }, FILE, 'Walls')).toHaveLength(1)
  })

  it('checks a Tall Tile against the sheet only where the same props give cols and rows', () => {
    const tallTiles = [{ tile: 1, height: 3 }]
    expect(tilemapParamFindings({ tallTiles }, FILE, 'Walls')).toEqual([])
    const [finding, ...rest] = tilemapParamFindings({ tallTiles, cols: 1, rows: 2 }, FILE, 'Walls')
    expect(rest).toEqual([])
    expect(finding?.message).toContain('so its height can be at most 2')
  })

  it('accepts oneWayTiles of whole tile numbers and reports any other (issue #342)', () => {
    for (const oneWayTiles of [[], [0, 3]]) expect(tilemapParamFindings({ oneWayTiles }, FILE, 'Ledges')).toEqual([])
    for (const oneWayTiles of [3, ['3'], [1.5], [-1], null]) {
      expect(tilemapParamFindings({ oneWayTiles }, FILE, 'Ledges').map((finding) => [finding.code, finding.ref])).toEqual([
        ['invalid-tilemap-param', 'Ledges:Tilemap.oneWayTiles'],
      ])
    }
  })

  it('reports a tallLayer that is not a finite number', () => {
    for (const tallLayer of ['1', null, Number.NaN]) {
      expect(tilemapParamFindings({ tallLayer }, FILE, 'Walls').map((finding) => finding.ref)).toEqual(['Walls:Tilemap.tallLayer'])
    }
  })
})

describe('Tilemap params in validate_project', () => {
  it('reaches them from a prefab, an override and an inline component', async () => {
    const project = await makeProject({
      'src/tiles/walls.tile.json': JSON.stringify({
        waicaPrefab: 1,
        type: 'tile',
        components: [{ type: 'Tilemap', props: { cols: 1, rows: 2, tallTiles: [{ tile: 0, height: 2 }] } }],
      }),
      [FILE]: JSON.stringify({
        waicaScene: 3,
        render: { sort: 'y' },
        entities: [
          { name: 'Walls', prefab: 'tiles/walls', overrides: { Tilemap: { tallLayer: 'front' } } },
          { name: 'Trees', components: [{ type: 'Tilemap', props: { tallTiles: [{ tile: 2 }] } }] },
        ],
      }),
    })
    roots.push(project)
    const { findings } = await validateProject(project)

    expect(findings.filter((finding) => finding.code === 'invalid-tilemap-param').map((finding) => finding.ref)).toEqual([
      'tiles/walls:Tilemap.tallTiles',
      'Walls:Tilemap.tallLayer',
      'Trees:Tilemap.tallTiles',
    ])
  })
})
