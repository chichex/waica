// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { AnimatedSprite } from './components/animated-sprite.js'
import { Tilemap } from './components/tilemap.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import type { OccluderGrid } from './light-field.js'
import { occluderSources } from './occluder-sources.js'
import { buildOccluderGrid } from './occluder-grid.js'
import { projectIsometric, unprojectIsometric } from './projection.js'
import { loadScene, type SceneEntityJson, type SceneRenderJson } from './scene.js'
import { readyGame, REGISTRY, stepFrame, useSpriteBatchTestEnvironment, type AnyMesh } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #386: a Tilemap ignores its entity's scale and rotation, when drawing
// as well. Its grid is the one truth: what it draws, what collides, what
// cellAt and cellBounds answer and what blocks light name the same cells,
// however its entity, or the parent it hangs from, is scaled, mirrored or
// turned.

useSpriteBatchTestEnvironment()

/**
 * A 3×2 map at cell size 1 whose column 2 of row 1 is a solid floor tile
 * (tile 0) and whose column 0 of row 0 is a wall two cells tall (tile 1, the
 * bottom cell of a 1×2 sheet, with tile 0 stacked on it).
 */
const MAP = {
  type: 'Tilemap',
  props: { cols: 1, rows: 2, mapWidth: 3, mapHeight: 2, cells: [1, -1, -1, -1, -1, 0], solidTiles: [0], tallTiles: [{ tile: 1, height: 2 }] },
}
const FLOOR = { column: 2, row: 1 }
const SPRITE = { type: 'AnimatedSprite', props: { clips: { idle: { frames: [0], fps: 1 } } } }
const MAP_AT: SceneEntityJson = { name: 'Map', position: [2, 1], components: [MAP] }

interface Placement {
  readonly name: string
  readonly entities: SceneEntityJson[]
  /** An entity whose sprite is flipped once the scene is loaded, mirroring the frame its children hang in (ADR 0060). */
  readonly flip?: string
}

const PLACEMENTS: readonly Placement[] = [
  { name: 'a scale', entities: [{ ...MAP_AT, scale: [2, 2, 1] }] },
  { name: 'a mirror', entities: [{ ...MAP_AT, scale: [-1, 1, 1] }] },
  { name: 'a rotation', entities: [{ ...MAP_AT, rotation: [0, 0, 90] }] },
  {
    name: 'a scaled and turned parent',
    entities: [{ name: 'Island', position: [1, 0], scale: [2, 2, 1], rotation: [0, 0, 30] }, { ...MAP_AT, parent: 'Island', position: [0.5, 0.5] }],
  },
  {
    name: 'a parent whose sprite flips',
    entities: [{ name: 'Island', position: [1, 0], components: [SPRITE] }, { ...MAP_AT, parent: 'Island', position: [1, 1] }],
    flip: 'Island',
  },
]

const PROJECTIONS: readonly { name: string; render: SceneRenderJson }[] = [
  { name: 'flat', render: {} },
  { name: 'isometric', render: { projection: 'isometric' } },
]

const round = (values: readonly number[]): number[] => values.map((value) => Number(value.toFixed(6)) || 0)

async function gameWith(render: SceneRenderJson, entities: SceneEntityJson[], flip?: string): Promise<Game> {
  const game = await readyGame()
  loadScene(game, { waicaScene: 3, render, entities }, { components: { ...REGISTRY.components, Tilemap } })
  if (flip) defined(defined(game.find(flip)).get(AnimatedSprite)).setFlipX(true)
  stepFrame(game)
  game.scene.updateMatrixWorld()
  return game
}

const mapOf = (game: Game): Entity => defined(game.find('Map'))
const tilemapOf = (game: Game): Tilemap => defined(mapOf(game).get(Tilemap))

/** The meshes under the map's node in tree order: its merged floor first, then its Tall Tile quads. */
function drawnMeshes(game: Game): AnyMesh[] {
  const found: AnyMesh[] = []
  mapOf(game).node.traverse((object) => {
    if ((object as Partial<AnyMesh>).isMesh === true) found.push(object as AnyMesh)
  })
  return found
}

/** The corners of the floor's one quad where they are drawn: x and y in render space. */
function drawnFloor(game: Game): number[][] {
  const floor = defined(drawnMeshes(game)[0])
  const position = floor.geometry.getAttribute('position')
  return Array.from({ length: position.count }, (_, index) => {
    const corner = new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(floor.matrixWorld)
    return round([corner.x, corner.y])
  })
}

/** The corners the floor cell's quad is drawn at when nothing turns or scales it: its cell bounds, projected. */
function expectedFloor(game: Game, isometric: boolean): number[][] {
  const bounds = defined(tilemapOf(game).cellBounds(FLOOR.column, FLOOR.row))
  if (!isometric) {
    return [[bounds.left, bounds.bottom], [bounds.right, bounds.bottom], [bounds.right, bounds.top], [bounds.left, bounds.top]].map(round)
  }
  const center = projectIsometric(bounds.centerX, bounds.centerY)
  return [[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]].map(([x = 0, y = 0]) => round([center.x + x, center.y + y]))
}

/** Each Tall Tile quad's world matrix in the plane: its x and y axes and its x and y position. */
function drawnTallTiles(game: Game): number[][] {
  return drawnMeshes(game).slice(1).map(({ matrixWorld: { elements: e } }) => round([e[0] ?? 0, e[1] ?? 0, e[4] ?? 0, e[5] ?? 0, e[12] ?? 0, e[13] ?? 0]))
}

function occludes(grid: OccluderGrid, x: number, y: number): boolean {
  const column = Math.floor((x - grid.originX) / grid.cellSize)
  const row = Math.floor((y - grid.originY) / grid.cellSize)
  return grid.solid[row * grid.columns + column] === 1
}

describe.each(PROJECTIONS)('a Tilemap in a $name scene ignores its entity\'s scale and rotation (issue #386)', ({ render }) => {
  const isometric = render.projection === 'isometric'

  it.each(PLACEMENTS)('draws each cell where its grid has it under $name', async ({ entities, flip }) => {
    const game = await gameWith(render, entities, flip)
    expect(drawnFloor(game)).toEqual(expectedFloor(game, isometric))
    // The Tall Tile stands as it does on a map nothing scales or turns, at the same place.
    const [x = 0, y = 0] = mapOf(game).position.toArray()
    const plain = await gameWith(render, [{ ...MAP_AT, position: [x, y] }])
    expect(drawnTallTiles(game)).toHaveLength(2)
    expect(drawnTallTiles(game)).toEqual(drawnTallTiles(plain))
    game.dispose()
    plain.dispose()
  })

  it.each(PLACEMENTS)('collides, answers cell queries and blocks light in the cell it draws under $name', async ({ entities, flip }) => {
    const game = await gameWith(render, entities, flip)
    const tilemap = tilemapOf(game)
    const bounds = defined(tilemap.cellBounds(FLOOR.column, FLOOR.row))
    // The middle of the drawn quad, back in logical space, is the floor cell.
    const [[left = 0, bottom = 0] = [], , [right = 0, top = 0] = []] = drawnFloor(game)
    const middle = isometric ? unprojectIsometric((left + right) / 2, (bottom + top) / 2) : { x: (left + right) / 2, y: (bottom + top) / 2 }
    expect(round([middle.x, middle.y])).toEqual(round([bounds.centerX, bounds.centerY]))
    expect(tilemap.cellAt(middle.x, middle.y)).toMatchObject(FLOOR)
    // A ray along the cell's row meets its Solid at the cell's left edge.
    const hit = game.query.ray(bounds.left - 1, bounds.centerY, 1, 0, 5, { with: [Tilemap] as const })
    expect(hit?.entity).toBe(mapOf(game))
    expect(hit?.distance).toBeCloseTo(1, 6)
    const grid = defined(buildOccluderGrid(occluderSources(game.entities)))
    expect(occludes(grid, bounds.centerX, bounds.centerY)).toBe(true)
    expect(occludes(grid, bounds.centerX - 1, bounds.centerY)).toBe(false)
    game.dispose()
  })
})

describe.each(PROJECTIONS)('a Tilemap in a $name scene, written at run time (#388 review)', ({ render }) => {
  it.each<{ name: string; scale: [number, number, number]; turn: number }>([
    { name: 'a zero scale', scale: [0, 0, 1], turn: 0 },
    { name: 'a mirror, a stretch and a turn', scale: [-2, 3, 1], turn: 1 },
  ])('draws the same after a script writes $name on the live entity', async ({ scale, turn }) => {
    const game = await gameWith(render, [MAP_AT])
    const floor = drawnFloor(game)
    const tallTiles = drawnTallTiles(game)
    const map = mapOf(game)
    map.scale.set(...scale)
    map.node.rotation.z = turn
    stepFrame(game)
    game.scene.updateMatrixWorld()
    expect(drawnFloor(game)).toEqual(floor)
    expect(drawnTallTiles(game)).toEqual(tallTiles)
    game.dispose()
  })
})
