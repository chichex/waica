// @vitest-environment happy-dom
import * as THREE from 'three'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { FakeTextureBackend, flush } from './assets/test-helpers.js'
import { authoringDefaults } from './authoring-defaults.js'
import { Sprite } from './components/sprite.js'
import { Tilemap } from './components/tilemap.js'
import type { Game } from './game.js'
import { isYSortBatchParticipant } from './render-sort.js'
import type { SceneRenderJson } from './scene.js'
import { spriteBatchesOf, spriteInstanceOf } from './sprite-batches.js'
import { defined } from './test-support.js'
import {
  instances,
  onRender,
  readyGame,
  renderFrame,
  transparentDrawOrder,
  useSpriteBatchTestEnvironment,
  type AnyMesh,
  type BasicMesh,
} from './test-sprite-batches.js'

useSpriteBatchTestEnvironment()

const WALL = '/wall.png'

/**
 * A 3×3 map whose centre cell holds a wall two cells tall: a 1×2 sheet whose
 * bottom cell (tile 1) is the wall's base and whose top cell (tile 0) is
 * stacked on it.
 */
function spawnWallMap(game: Game, props: Record<string, unknown> = {}): Tilemap {
  return game.spawn('Map').add(Tilemap, {
    texture: WALL,
    cols: 1,
    rows: 2,
    mapWidth: 3,
    mapHeight: 3,
    cells: [-1, -1, -1, -1, 1, -1, -1, -1, -1],
    tallTiles: [{ tile: 1, height: 2 }],
    layer: -2,
    ...props,
  })
}

function spawnSprite(game: Game, name: string, [x, y]: [number, number]): void {
  const entity = game.spawn(name)
  entity.position.set(x, y, 0)
  entity.add(Sprite, { texture: '/hero.png' })
}

/** What the map draws, under the Grid Frame its node holds (ADR 0064): its floor mesh first, then its Tall Tile quads. */
function mapArt(game: Game): THREE.Object3D[] {
  return defined(defined(game.find('Map')).node.children[0]).children
}

/** The map's merged floor mesh. */
const floorOf = (game: Game): BasicMesh => defined(mapArt(game)[0]) as BasicMesh

/** The Tall Tile quads under the map's Grid Frame: Sprite Batch anchors, or their own meshes with batching off. */
function tallQuads(game: Game): THREE.Object3D[] {
  return mapArt(game).slice(1)
}

/** Names what each drawn mesh shows: a run's instances by their view x, a mesh by its entity. */
function labelBy(game: Game, byX: Record<number, string>): (mesh: AnyMesh) => string {
  return (mesh) => {
    if (!(mesh instanceof THREE.InstancedMesh)) {
      // A map's quads hang one level deeper, from its Grid Frame (ADR 0064).
      return game.entities.find((entity) => entity.node === mesh.parent || entity.node === mesh.parent?.parent)?.name ?? '?'
    }
    const xs = Array.from({ length: mesh.count }, (_, i) => mesh.instanceMatrix.array[i * 16 + 12] ?? NaN)
    return xs.map((x) => byX[x] ?? '?').join(',')
  }
}

function drawOrder(game: Game, byX: Record<number, string>): string[] {
  let order: string[] = []
  onRender(() => {
    order = transparentDrawOrder(game, labelBy(game, byX))
  })
  renderFrame(game)
  return order
}

it('adds tallTiles and tallLayer to the authorable props and joins y-sort as a batch participant', () => {
  expect(authoringDefaults(Tilemap)).toMatchObject({ tallTiles: [], tallLayer: 0 })
  expect(isYSortBatchParticipant(new Tilemap())).toBe(true)
})

it('copies the tallTiles it is given', () => {
  const tilemap = new Tilemap()
  const authored = [{ tile: 1, height: 2 }]
  tilemap.tallTiles = authored
  authored.push({ tile: 2, height: 1 })
  expect(tilemap.tallTiles).toEqual([{ tile: 1, height: 2 }])
})

it('leaves a Tall Tile out of the flat mesh and draws its stack as Sprite Batch instances', async () => {
  const game = await readyGame()
  spawnWallMap(game, { cells: [0, -1, -1, -1, 1, -1, -1, -1, -1] })
  await flush()
  const floor = floorOf(game)
  // Only cell 0's flat tile is left in the merged mesh: one quad.
  expect(floor.geometry.getAttribute('position').count).toBe(4)

  const quads = tallQuads(game)
  expect(quads.map((quad) => spriteInstanceOf(quad) !== undefined)).toEqual([true, true])
  expect(quads.map((quad) => [quad.position.x, quad.position.y, quad.scale.x, quad.scale.y])).toEqual([
    [1.5, 1.5, 1, 1],
    [1.5, 2.5, 1, 1],
  ])
  // The base quad shows the sheet's bottom cell (tile 1), the one above it the top cell (tile 0).
  expect(quads.map((quad) => defined(spriteInstanceOf(quad)).uvOffset.toArray())).toEqual([[0, 0], [0, 0.5]])
  expect(quads.map((quad) => defined(spriteInstanceOf(quad)).uvRepeat.toArray())).toEqual([[1, 0.5], [1, 0.5]])
  game.dispose()
})

/** A wall map's Tall Tile quads after one frame: instances of a batched scene, meshes of an unbatched one. */
async function drawnQuads(render: SceneRenderJson): Promise<{ matrix: number[]; uv: number[] }[]> {
  const game = await readyGame()
  game.setSceneRender(render)
  spawnWallMap(game)
  await flush()
  renderFrame(game)
  const floor = floorOf(game)
  const meshes = tallQuads(game) as BasicMesh[]
  const records = render.batch === false
    ? meshes.map((mesh) => {
      expect(mesh.material).toBe(floor.material)
      // PlaneGeometry's corners: top-left, top-right, bottom-left, bottom-right.
      const [, , right, top, left, bottom] = Array.from(mesh.geometry.getAttribute('uv').array, (value) => defined(value))
      return { matrix: modelView(game, mesh), uv: [defined(right) - defined(left), defined(top) - defined(bottom), defined(left), defined(bottom)] }
    })
    : instances(game).map(({ matrix, uv }) => ({ matrix, uv }))
  game.dispose()
  return records
}

it('draws the same quads and UVs with batching off, each a mesh sharing the map material', async () => {
  const batched = await drawnQuads({})
  expect(batched).toHaveLength(2)
  expect(await drawnQuads({ batch: false })).toEqual(batched)
})

it('draws a texture-less map, and one whose sheet failed, in its flat color', async () => {
  const textures = new FakeTextureBackend()
  textures.failUrl('/missing.png')
  for (const texture of ['', '/missing.png']) {
    const game = await readyGame(textures)
    spawnWallMap(game, { texture, color: 0x336699 })
    await flush()
    renderFrame(game)
    const [record] = instances(game)
    expect(defined(record).map).toBeNull()
    expect(defined(record).color).toEqual(new THREE.Color().setHex(0x336699).toArray().map(Math.fround))
    game.dispose()
  }
})

it('moves its quads to the batch of its new art when the texture, pixelArt or color change', async () => {
  const game = await readyGame()
  const tilemap = spawnWallMap(game, { pixelArt: false, color: 0x336699 })
  await flush()
  const drawn = () => {
    renderFrame(game)
    return instances(game)
  }
  expect(drawn().map((record) => record.map?.magFilter)).toEqual([THREE.LinearFilter, THREE.LinearFilter])

  tilemap.pixelArt = true
  await flush()
  expect(drawn().map((record) => record.map?.magFilter)).toEqual([THREE.NearestFilter, THREE.NearestFilter])

  const flat = (hex: number) => new THREE.Color().setHex(hex).toArray().map(Math.fround)
  tilemap.texture = ''
  expect(drawn().map((record) => [record.map, record.color])).toEqual([[null, flat(0x336699)], [null, flat(0x336699)]])
  tilemap.color = 0x112233
  expect(drawn().map((record) => record.color)).toEqual([flat(0x112233), flat(0x112233)])
  game.dispose()
})

it('rebuilds its quads for the new projection when the scene changes it', async () => {
  const game = await readyGame()
  spawnWallMap(game)
  await flush()
  game.setSceneRender({ projection: 'isometric' })
  expect(tallQuads(game).map((quad) => [quad.position.x, quad.position.y, quad.scale.x, quad.scale.y])).toEqual([
    [0, -1.5, 2, 1],
    [0, -0.5, 2, 1],
  ])
  game.setSceneRender({})
  expect(tallQuads(game).map((quad) => [quad.position.x, quad.position.y, quad.scale.x, quad.scale.y])).toEqual([
    [1.5, 1.5, 1, 1],
    [1.5, 2.5, 1, 1],
  ])
  game.dispose()
})

it('attaches its quads once when it becomes ready, and once more when its sheet settles', async () => {
  const game = await readyGame()
  const attach = vi.spyOn(defined(spriteBatchesOf(game)), 'attach')
  spawnWallMap(game)
  expect(attach).toHaveBeenCalledTimes(2)
  // The sheet's pixel size drives the UVs, so its arrival rebuilds them.
  await flush()
  expect(attach).toHaveBeenCalledTimes(4)
  game.dispose()
})

it('rebuilds its quads when the map or the Tall Tiles change, and releases them when destroyed', async () => {
  const game = await readyGame()
  const tilemap = spawnWallMap(game)
  await flush()
  expect(tallQuads(game)).toHaveLength(2)

  tilemap.cells = [1, -1, -1, -1, 1, -1, -1, -1, 1]
  expect(tallQuads(game)).toHaveLength(6)
  tilemap.tallTiles = [{ tile: 1, height: 1 }]
  expect(tallQuads(game)).toHaveLength(3)
  tilemap.tallTiles = []
  expect(tallQuads(game)).toHaveLength(0)
  // The cells are flat tiles again.
  expect(floorOf(game).geometry.getAttribute('position').count).toBe(12)

  tilemap.tallTiles = [{ tile: 1, height: 2 }]
  defined(game.find('Map')).destroy()
  renderFrame(game)
  expect(instances(game)).toEqual([])
  game.dispose()
})

it('stands in its tallLayer band when the scene does not y-sort', async () => {
  const game = await readyGame()
  const tilemap = spawnWallMap(game, { tallLayer: 2 })
  await flush()
  renderFrame(game)
  expect(tallQuads(game).map((quad) => quad.position.z)).toEqual([0.02, 0.02])
  tilemap.tallLayer = -1
  expect(tallQuads(game).map((quad) => quad.position.z)).toEqual([-0.01, -0.01])
  game.dispose()
})

/** The model-view matrix of a mesh, as Float32 like an instance carries it. */
function modelView(game: Game, mesh: THREE.Object3D): number[] {
  game.scene.updateMatrixWorld()
  game.camera.updateMatrixWorld()
  const matrix = new THREE.Matrix4().multiplyMatrices(game.camera.matrixWorldInverse, mesh.matrixWorld)
  return Array.from(new Float32Array(matrix.elements))
}

for (const render of [{ sort: 'y' }, { sort: 'y', batch: false }] satisfies SceneRenderJson[]) {
  it(`draws a Tall Tile in front of what stands behind it and behind what stands in front, ${JSON.stringify(render)}`, async () => {
    const game = await readyGame()
    game.setSceneRender(render)
    spawnWallMap(game)
    spawnSprite(game, 'Behind', [1.25, 2.25])
    spawnSprite(game, 'Front', [1.75, 0.75])
    await flush()
    const byX = { 1.25: 'Behind', 1.5: 'Map', 1.75: 'Front' }

    expect(drawOrder(game, byX)).toEqual(['Behind', 'Map', 'Map', 'Front'])

    // Walking round to the front of the wall: from then on it draws over the wall.
    defined(game.find('Behind')).position.y = 1
    expect(drawOrder(game, byX)).toEqual(['Map', 'Map', 'Behind', 'Front'])
    game.dispose()
  })
}

it('sorts an isometric Tall Tile by its projected cell centre', async () => {
  const game = await readyGame()
  game.setSceneRender({ sort: 'y', projection: 'isometric' })
  spawnWallMap(game)
  // The wall's cell (1, 1) centres at logical (1.5, 1.5): render y −1.5. Behind is
  // higher on screen (render y −1), Front lower (−2).
  spawnSprite(game, 'Behind', [1.25, 0.75])
  spawnSprite(game, 'Front', [1.75, 2.25])
  await flush()

  expect(drawOrder(game, { 0.5: 'Behind', 0: 'Map', [-0.5]: 'Front' })).toEqual(['Behind', 'Map', 'Map', 'Front'])
  const quads = tallQuads(game)
  expect(quads.map((quad) => [quad.position.x, quad.position.y, quad.scale.x, quad.scale.y])).toEqual([
    [0, -1.5, 2, 1],
    [0, -0.5, 2, 1],
  ])
  game.dispose()
})

it('gives every quad of one Tall Tile the z of its single y-sort entry', async () => {
  const game = await readyGame()
  game.setSceneRender({ sort: 'y' })
  const tilemap = spawnWallMap(game, { cells: [1, -1, -1, -1, 1, -1, -1, -1, -1] })
  await flush()
  renderFrame(game)

  expect(tilemap.ySortEntries()).toEqual([{ layer: 0, y: 0.5 }, { layer: 0, y: 1.5 }])
  const [front, frontTop, back, backTop] = tallQuads(game).map((quad) => quad.position.z)
  expect(front).toBe(frontTop)
  expect(back).toBe(backTop)
  // Cell 0 is lower on screen, so in front.
  expect(defined(front)).toBeGreaterThan(defined(back))
  game.dispose()
})

it('sorts by where its entity stands', async () => {
  const game = await readyGame()
  game.setSceneRender({ sort: 'y' })
  const tilemap = spawnWallMap(game)
  defined(game.find('Map')).position.set(0, 10, 0)
  await flush()
  renderFrame(game)
  expect(tilemap.ySortEntries()).toEqual([{ layer: 0, y: 11.5 }])
  tilemap.tallLayer = 1
  expect(tilemap.ySortEntries()).toEqual([{ layer: 1, y: 11.5 }])
  game.dispose()
})

it('treats a tallLayer that is not a finite number as 0, so the sprites around it keep their depth', async () => {
  const game = await readyGame()
  game.setSceneRender({ sort: 'y', batch: false })
  // The sprite's band is the lower one: its width is the gap to the Tall Tiles' layer above.
  spawnSprite(game, 'Hero', [1.25, 2.25])
  const tilemap = spawnWallMap(game, { tallLayer: 'front' })
  await flush()
  renderFrame(game)

  const depths = [defined(defined(game.find('Hero')).node.children[0]), ...tallQuads(game)].map((mesh) => mesh.position.z)
  expect(depths.every(Number.isFinite), String(depths)).toBe(true)
  expect(tilemap.tallLayer).toBe(0)
  expect(tilemap.ySortEntries()).toEqual([{ layer: 0, y: 1.5 }])
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
    tilemap.tallLayer = value
    expect(tilemap.tallLayer).toBe(0)
  }
  game.dispose()
})
