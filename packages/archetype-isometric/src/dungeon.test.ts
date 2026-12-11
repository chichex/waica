import { expect, it } from 'vitest'
import { lightVisibility, type LightField, type OccluderGrid, type SceneEntityJson } from '@waica/engine'
import { ARCHETYPE } from './manifest'
import { ISOMETRIC_PREFABS } from './prefabs'
import { ISOMETRIC_DUNGEON_SCENE } from './dungeon'
import { ISOMETRIC_CAVE_SCENE, ISOMETRIC_SCENE } from './scene-default'
import { defined } from '../../engine/src/test-support'

interface MapOverride {
  mapWidth: number
  mapHeight: number
  cells: number[]
  solidTiles?: number[]
}

function componentProps(prefab: string, type: string): Record<string, unknown> {
  return defined(defined(defined(ISOMETRIC_PREFABS[prefab]).components.find((c) => c.type === type)).props)
}

function torches(): SceneEntityJson[] {
  return ISOMETRIC_DUNGEON_SCENE.entities.filter((entity) => entity.prefab === 'objects/torch')
}

/** A dungeon Tilemap entity's map, as its scene overrides it. */
function mapOf(name: string): MapOverride {
  const entity = defined(ISOMETRIC_DUNGEON_SCENE.entities.find((candidate) => candidate.name === name))
  return entity.overrides?.['Tilemap'] as unknown as MapOverride
}

/** Which cells of a dungeon Tilemap entity are solid, its prefab's solidTiles unless overridden. */
function solidCells(name: string, prefab: string): number[] {
  const map = mapOf(name)
  const solidTiles = new Set(map.solidTiles ?? (componentProps(prefab, 'Tilemap')['solidTiles'] as number[]))
  return map.cells.map((tile) => (solidTiles.has(tile) ? 1 : 0))
}

/** The solid cells of the dungeon's ground and walls as the light-map sees them (cell size 1, origin 0). */
function dungeonGrid(): OccluderGrid {
  const ground = mapOf('Ground')
  const floor = solidCells('Ground', 'tiles/ground')
  const walls = solidCells('Walls', 'tiles/walls')
  return {
    originX: 0,
    originY: 0,
    cellSize: 1,
    columns: ground.mapWidth,
    rows: ground.mapHeight,
    solid: Uint8Array.from(floor, (solid, index) => solid | (walls[index] ?? 0)),
  }
}

function torchLight(entity: SceneEntityJson): LightField {
  const props = componentProps('objects/torch', 'Light')
  const [x, y] = defined(entity.position)
  return {
    x,
    y,
    radius: props['radius'] as number,
    color: [1, 1, 1],
    intensity: 1,
    bands: 0,
    softness: 0,
    castShadows: true,
  }
}

it('dungeon (CA-14): is an extra scene of the archetype, lit with a low Ambient Light and a vignette', () => {
  expect(ARCHETYPE.extraScenes).toEqual({ cave: ISOMETRIC_CAVE_SCENE, dungeon: ISOMETRIC_DUNGEON_SCENE })
  const render = defined(ISOMETRIC_DUNGEON_SCENE.render)
  expect(render.projection).toBe('isometric')
  expect(defined(render.lighting?.ambient?.intensity)).toBeLessThan(0.5)
  expect(render.post?.vignette).toBeDefined()
  for (const entity of ISOMETRIC_DUNGEON_SCENE.entities) {
    expect(ISOMETRIC_PREFABS[defined(entity.prefab)], entity.name).toBeDefined()
  }
})

it('dungeon (CA-14): has at least two torches, each an animated Emissive torch with a pool of light', () => {
  expect(torches().length).toBeGreaterThanOrEqual(2)
  const radius = componentProps('objects/torch', 'Light')['radius'] as number
  // Pools of light, not the whole room tinted (round 3).
  expect(radius).toBeGreaterThanOrEqual(2.5)
  expect(radius).toBeLessThanOrEqual(3)
  const sprite = componentProps('objects/torch', 'AnimatedSprite')
  expect(sprite['texture']).toBe('waica:iso-torch')
  expect(sprite['emissive']).toBe(true)
  expect([sprite['cols'], sprite['rows']]).toEqual([3, 2])
  expect(Object.values(sprite['clips'] as Record<string, { frames: number[] }>)[0]?.frames).toEqual([0, 1, 2, 3, 4, 5])
})

it('dungeon (CA-14, round 3): stands every torch on a floor cell, never on a solid tile (#152)', () => {
  const grid = dungeonGrid()
  for (const torch of torches()) {
    const [x, y] = defined(torch.position)
    expect(grid.solid[Math.floor(y) * grid.columns + Math.floor(x)], torch.name).toBe(0)
  }
})

it('dungeon (CA-14, round 3): a stone floor, and a solid wall cube on every wall cell', () => {
  expect(new Set(mapOf('Ground').cells)).toEqual(new Set([4]))
  expect(solidCells('Ground', 'tiles/ground')).not.toContain(1)
  const walls = mapOf('Walls')
  expect([walls.mapWidth, walls.mapHeight]).toEqual([mapOf('Ground').mapWidth, mapOf('Ground').mapHeight])
  const wallCells = walls.cells.flatMap((tile, index) => (tile === -1 ? [] : [index]))
  expect(new Set(walls.cells)).toEqual(new Set([-1, 1]))
  expect(solidCells('Walls', 'tiles/walls').flatMap((solid, index) => (solid === 1 ? [index] : []))).toEqual(wallCells)
  expect(wallCells).toHaveLength(43)
})

it('dungeon (issue #288): draws its walls as Tall Tiles of one Tilemap, not one entity per cube', () => {
  const walls = defined(ISOMETRIC_DUNGEON_SCENE.entities.find((entity) => entity.name === 'Walls'))
  expect(walls.prefab).toBe('tiles/walls')
  expect(walls.position).toEqual([0, 0])
  const tilemap = componentProps('tiles/walls', 'Tilemap')
  expect(tilemap['texture']).toBe('waica:iso-wall')
  // The 64×64 cube in two 64×32 cells: the base (tile 1) under its top (tile 0).
  expect([tilemap['cols'], tilemap['rows'], tilemap['cellWidth'], tilemap['cellHeight']]).toEqual([1, 2, 64, 32])
  expect(tilemap['tallTiles']).toEqual([{ tile: 1, height: 2 }])
  expect(tilemap['solidTiles']).toEqual([1])
  expect(ISOMETRIC_DUNGEON_SCENE.entities.filter((entity) => entity.name.startsWith('Wall-'))).toEqual([])
  expect(ISOMETRIC_DUNGEON_SCENE.render?.sort).toBe('y')
})

it('dungeon (CA-14): puts solid wall tiles between its torches and a chamber behind them', () => {
  const grid = dungeonGrid()
  const lights = torches().map(torchLight)
  // A point a torch reaches by distance but no torch sees: the wall is what darkens it.
  const shadowed = { x: 6.1, y: 4.5 }
  expect(lights.some((light) => Math.hypot(shadowed.x - light.x, shadowed.y - light.y) < light.radius)).toBe(true)
  for (const light of lights) expect(lightVisibility(grid, light, shadowed)).toBe(0)
  const lit = { x: 3.5, y: 4.5 }
  expect(lights.some((light) => lightVisibility(grid, light, lit) === 1)).toBe(true)
})

it('dungeon (CA-14): is reached from the cave by a Scene Transition and leads back to it', () => {
  const caveDoors = ISOMETRIC_CAVE_SCENE.entities.filter((entity) => entity.prefab === 'objects/door')
  expect(caveDoors.map((door) => door.overrides?.['SceneTransition'])).toContainEqual({ scene: 'dungeon' })
  const back = ISOMETRIC_DUNGEON_SCENE.entities.filter((entity) => entity.prefab === 'objects/door')
  expect(back.map((door) => door.overrides?.['SceneTransition'])).toEqual([{ scene: 'cave' }])
})

it('dungeon (CA-14): leaves main and cave unlit, with no Post Effect', () => {
  for (const scene of [ISOMETRIC_SCENE, ISOMETRIC_CAVE_SCENE]) {
    expect(scene.render).toEqual({ sort: 'y', projection: 'isometric' })
  }
})
