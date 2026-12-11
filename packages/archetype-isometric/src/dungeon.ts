import type { PrefabJson, SceneJson } from '@waica/engine'

/** The dungeon's map: 10×10, a stone floor (`tiles/ground` index 4) walled by `tiles/walls`. */
export const ISOMETRIC_DUNGEON_MAP_WIDTH = 10
export const ISOMETRIC_DUNGEON_MAP_HEIGHT = 10
/** The grey stone with a cross: the floor, under the walls too. */
const STONE = 4
/** `tiles/walls`' Tall Tile: the stone cube, standing on its cell. */
const WALL = 1
const NO_WALL = -1
/** The wall between the torch-lit hall and the dark chamber, open at its far end. */
const WALL_COLUMN = 5
const WALL_GAP_ROW = 8

function isWall(column: number, row: number): boolean {
  const width = ISOMETRIC_DUNGEON_MAP_WIDTH
  const height = ISOMETRIC_DUNGEON_MAP_HEIGHT
  if (column === 0 || row === 0 || column === width - 1 || row === height - 1) return true
  return column === WALL_COLUMN && row !== WALL_GAP_ROW
}

const DUNGEON_CELL_COUNT = ISOMETRIC_DUNGEON_MAP_WIDTH * ISOMETRIC_DUNGEON_MAP_HEIGHT

export const ISOMETRIC_DUNGEON_GROUND_CELLS = Array.from({ length: DUNGEON_CELL_COUNT }, () => STONE)

export const ISOMETRIC_DUNGEON_WALL_CELLS = Array.from({ length: DUNGEON_CELL_COUNT }, (_, index) =>
  isWall(index % ISOMETRIC_DUNGEON_MAP_WIDTH, Math.floor(index / ISOMETRIC_DUNGEON_MAP_WIDTH)) ? WALL : NO_WALL,
)

/**
 * The dungeon's walls (issue #288): a Tilemap whose tileset is the stone
 * cube (hawkbirdtree, CC0) cut into two 64×32 cells, the cube's base (tile 1)
 * under its top (tile 0). Tile 1 is a Tall Tile two cells high, so each wall
 * stands on its cell and y-sorts with the characters around it; it is also
 * the solid tile that blocks movement and light. Its default map is one cube.
 */
export const ISOMETRIC_WALLS_PREFAB: PrefabJson = {
  waicaPrefab: 1,
  type: 'tile',
  components: [
    {
      type: 'Tilemap',
      props: {
        texture: 'waica:iso-wall',
        cols: 1,
        rows: 2,
        cellWidth: 64,
        cellHeight: 32,
        pixelArt: true,
        mapWidth: 1,
        mapHeight: 1,
        cellSize: 1,
        cells: [WALL],
        solidTiles: [WALL],
        tallTiles: [{ tile: WALL, height: 2 }],
        layer: -1,
      },
    },
  ],
}

/**
 * A torch (issue #78; art "Animated Pixel Torch" by XLIVE99, CC0): six 32×32
 * frames, Emissive so the flame stays bright whatever the Ambient Light, and
 * a warm Light that the walls stop — a pool of light, not the whole room.
 */
export const ISOMETRIC_TORCH_PREFAB: PrefabJson = {
  waicaPrefab: 1,
  type: 'object',
  components: [
    {
      type: 'AnimatedSprite',
      props: {
        texture: 'waica:iso-torch',
        cols: 3,
        rows: 2,
        pixelArt: true,
        width: 1,
        height: 1,
        anchorY: 2 / 32,
        clips: { burn: { frames: [0, 1, 2, 3, 4, 5], fps: 8 } },
        initialClip: 'burn',
        emissive: true,
      },
    },
    {
      type: 'Light',
      props: { radius: 3, color: 0xffb366, intensity: 1, softness: 0.25 },
    },
  ],
}

/**
 * The third demo scene (issue #78 CA-14): a dark dungeon reached from the
 * cave. Two torches on the floor light the hall; the wall down its middle
 * keeps the chamber behind it dark, and a vignette closes the frame. A fixed
 * camera frames the whole room.
 */
export const ISOMETRIC_DUNGEON_SCENE: SceneJson = {
  waicaScene: 3,
  render: {
    sort: 'y',
    projection: 'isometric',
    lighting: { ambient: { color: '#5a6a9a', intensity: 0.3 } },
    post: { vignette: { intensity: 0.45, radius: 0.35 } },
  },
  camera: { position: [0, -5], zoom: 12 },
  entities: [
    {
      name: 'Ground',
      prefab: 'tiles/ground',
      position: [0, 0],
      overrides: {
        Tilemap: {
          mapWidth: ISOMETRIC_DUNGEON_MAP_WIDTH,
          mapHeight: ISOMETRIC_DUNGEON_MAP_HEIGHT,
          cells: ISOMETRIC_DUNGEON_GROUND_CELLS,
          solidTiles: [],
        },
      },
    },
    {
      name: 'Walls',
      prefab: 'tiles/walls',
      position: [0, 0],
      overrides: {
        Tilemap: {
          mapWidth: ISOMETRIC_DUNGEON_MAP_WIDTH,
          mapHeight: ISOMETRIC_DUNGEON_MAP_HEIGHT,
          cells: ISOMETRIC_DUNGEON_WALL_CELLS,
        },
      },
    },
    { name: 'Player', prefab: 'characters/player', position: [2, 8] },
    { name: 'Torch-1', prefab: 'objects/torch', position: [3.5, 3.5] },
    { name: 'Torch-2', prefab: 'objects/torch', position: [3.5, 5.5] },
    {
      name: 'Door',
      prefab: 'objects/door',
      position: [1.5, 1.5],
      overrides: { SceneTransition: { scene: 'cave' } },
    },
  ],
  ui: ['health'],
}
