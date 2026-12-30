// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three'
import { FakeTextureBackend, flush } from '../assets/test-helpers'
import { authoringDefaults } from '../authoring-defaults'
import { Component, type SolidContact } from '../component'
import { DynamicBody } from './dynamic-body'
import { Tilemap } from './tilemap'
import { Game } from '../game'
import { isYSortBatchParticipant } from '../render-sort'
import { loadScene } from '../scene'
import { defined } from '../test-support'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

class ContactProbe extends Component {
  readonly contacts: SolidContact[] = []
  override onContact(contact: SolidContact): void {
    this.contacts.push(contact)
  }
}

function makeGame(textures?: FakeTextureBackend): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, {
    clientWidth: { value: 640 },
    clientHeight: { value: 360 },
  })
  document.body.append(canvas)
  return new Game(textures ? { canvas, textures } : { canvas })
}

function geometryOf(tilemapEntity: ReturnType<Game['spawn']>) {
  // The mesh hangs from the map's Grid Frame, its node's first child (ADR 0064).
  const mesh = defined(tilemapEntity.node.children[0]).children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  const positions = [...mesh.geometry.getAttribute('position').array]
  const uvs = [...mesh.geometry.getAttribute('uv').array]
  return { mesh, positions, uvs }
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Tilemap authoring surface', () => {
  it('lists exactly the authorable props and joins y-sort only through its Tall Tiles (ADR 0041)', () => {
    expect(authoringDefaults(Tilemap)).toEqual({
      texture: '',
      color: 0xffffff,
      cols: 1,
      rows: 1,
      gridOffsetX: 0,
      gridOffsetY: 0,
      spacingX: 0,
      spacingY: 0,
      cellWidth: 0,
      cellHeight: 0,
      pixelArt: true,
      mapWidth: 1,
      mapHeight: 1,
      cellSize: 1,
      cells: [],
      solidTiles: [],
      oneWayTiles: [],
      layer: 0,
      tallTiles: [],
      tallLayer: 0,
    })
    expect(isYSortBatchParticipant(new Tilemap())).toBe(true)
    expect(new Tilemap().ySortEntries()).toEqual([])
  })
})

describe('Tilemap merged rendering', () => {
  const layerZ = Math.fround(0.03)

  it.each([
    {
      name: 'identity',
      projection: undefined,
      positions: [0, 0, layerZ, 1, 0, layerZ, 1, 1, layerZ, 0, 1, layerZ],
    },
    {
      name: 'isometric',
      projection: 'isometric' as const,
      positions: [-1, -1, layerZ, 1, -1, layerZ, 1, 0, layerZ, -1, 0, layerZ],
    },
  ])('builds one exact quad for a 2x1 map in $name mode', ({ projection, positions }) => {
    const game = makeGame()
    if (projection) game.setSceneRender({ projection })
    const entity = game.spawn('Map')
    const tilemap = entity.add(Tilemap, {
      cols: 2,
      rows: 1,
      mapWidth: 2,
      mapHeight: 1,
      cells: [1, -1],
      layer: 3,
    })

    const geometry = geometryOf(entity)
    expect(geometry.positions).toEqual(positions)
    expect(geometry.uvs).toEqual([0.5, 0, 1, 0, 1, 1, 0.5, 1])
    expect(geometry.mesh.geometry.getIndex()?.array).toEqual(new Uint32Array([0, 1, 2, 0, 2, 3]))

    tilemap.cells = [-1, 0]
    expect(geometryOf(entity).positions).toHaveLength(12)
    expect(geometryOf(entity).positions.slice(0, 2)).toEqual(
      projection ? [0, -1.5] : [1, 0],
    )
    game.dispose()
  })

  it('rebuilds existing geometry when projection mode changes', () => {
    const game = makeGame()
    const entity = game.spawn('Map')
    entity.add(Tilemap, { mapWidth: 1, mapHeight: 1, cells: [0] })

    expect(geometryOf(entity).positions.slice(0, 2)).toEqual([0, 0])

    game.setSceneRender({ projection: 'isometric' })
    expect(geometryOf(entity).positions.slice(0, 2)).toEqual([-1, -1])

    game.setSceneRender()
    expect(geometryOf(entity).positions.slice(0, 2)).toEqual([0, 0])
    game.dispose()
  })

  it('draws nothing without a tile, as WebGLRenderer skipped a zero-count draw (WebGPURenderer issues it)', () => {
    const game = makeGame()
    const entity = game.spawn('Map')
    const tilemap = entity.add(Tilemap, { cellSize: 1, mapWidth: 2, mapHeight: 1, cells: [-1, -1] })
    expect(geometryOf(entity).mesh.visible).toBe(false)

    tilemap.cells = [0, -1]
    expect(geometryOf(entity).mesh.visible).toBe(true)

    tilemap.cells = [-1, -1]
    expect(geometryOf(entity).mesh.visible).toBe(false)
    game.dispose()
  })

  it('empty-pads short cell arrays and ignores values past the map area', () => {
    const game = makeGame()
    const entity = game.spawn('Map')
    const tilemap = entity.add(Tilemap, {
      mapWidth: 2,
      mapHeight: 2,
      cells: [0, -1, 0, -1, 0, 0],
    })

    expect(geometryOf(entity).positions).toHaveLength(8 * 3)
    tilemap.cells = [0]
    expect(geometryOf(entity).positions).toHaveLength(4 * 3)
    game.dispose()
  })
})

describe('Tilemap derived collision', () => {
  it('rebuilds one owner-bound Solid per solid tile', () => {
    const game = makeGame()
    const entity = game.spawn('Map')
    entity.position.set(5, -2, 0)
    const tilemap = entity.add(Tilemap, {
      mapWidth: 2,
      mapHeight: 1,
      cellSize: 2,
      cells: [3, 4],
      solidTiles: [4],
    })

    expect(tilemap.solids()).toHaveLength(1)
    expect(tilemap.solids()[0]).toMatchObject({
      entity,
      width: 2,
      height: 2,
      offsetX: 3,
      offsetY: 1,
    })
    expect(tilemap.solids()[0]?.left).toBe(7)
    expect(tilemap.solids()[0]?.right).toBe(9)

    tilemap.solidTiles = [3, 4]
    expect(tilemap.solids()).toHaveLength(2)
    game.dispose()
  })

  it('stops a DynamicBody flush, slides along adjacent cells and reports the Tilemap entity', () => {
    const game = makeGame()
    const mapEntity = game.spawn('Map')
    mapEntity.position.set(2, 0, 0)
    mapEntity.add(Tilemap, {
      mapWidth: 1,
      mapHeight: 2,
      cells: [0, 0],
      solidTiles: [0],
    })
    const mover = game.spawn('Mover')
    mover.position.set(0, 0.5, 0)
    const body = mover.add(DynamicBody, { vx: 10, vy: 4 })
    const probe = mover.add(ContactProbe)

    body.onUpdate(0.2)

    expect(mover.position.x).toBeCloseTo(1.5, 3)
    expect(mover.position.y).toBeCloseTo(1.3, 3)
    expect(probe.contacts[0]?.entity).toBe(mapEntity)
    expect(probe.contacts[0]?.solid).toBe(mapEntity.get(Tilemap)?.solids()[0])
    game.dispose()
  })
})

describe('Tilemap one-way tiles (issue #342)', () => {
  it('derives a One-way Solid per one-way tile, whether it is a solid tile too or not', () => {
    const game = makeGame()
    const tilemap = game.spawn('Map').add(Tilemap, {
      mapWidth: 3,
      mapHeight: 1,
      cells: [1, 2, 3],
      solidTiles: [1, 2],
      oneWayTiles: [2, 3],
    })

    expect(tilemap.solids().map((solid) => solid.oneWay)).toEqual([false, true, true])
    tilemap.oneWayTiles = []
    expect(tilemap.solids().map((solid) => solid.oneWay)).toEqual([false, false])
    game.dispose()
  })

  it('lets a body rise up through a one-way cell and land on it from above', () => {
    const game = makeGame()
    game.spawn('Map').add(Tilemap, { mapWidth: 1, mapHeight: 1, cells: [0], oneWayTiles: [0] })
    const rising = game.spawn('Rising')
    rising.position.set(0.5, -1, 0)
    const up = rising.add(DynamicBody, { vy: 10, width: 0.5, height: 0.5 })
    const falling = game.spawn('Falling')
    falling.position.set(0.5, 2, 0)
    const down = falling.add(DynamicBody, { vy: -10, width: 0.5, height: 0.5 })

    up.onUpdate(0.3)
    down.onUpdate(0.3)

    expect(rising.position.y).toBeCloseTo(2, 6)
    expect(falling.position.y).toBeCloseTo(1.25, 3)
    game.dispose()
  })

})

describe('Tilemap empty cells (PR #372 review)', () => {
  it('derives no Solid for an empty cell, whatever the lists hold', () => {
    const game = makeGame()
    const tilemap = game.spawn('Map').add(Tilemap, {
      mapWidth: 3,
      mapHeight: 1,
      cells: [-1, 0],
      solidTiles: [-1],
      oneWayTiles: [-1, 0],
    })

    expect(tilemap.solids()).toHaveLength(1)
    expect(tilemap.solids()[0]).toMatchObject({ offsetX: 1.5, oneWay: true })
    game.dispose()
  })

})

describe('Tilemap one-way tiles that are not a list (issue #342)', () => {
  it('keeps an unusable oneWayTiles from breaking the map', () => {
    const game = makeGame()
    const tilemap = game.spawn('Map').add(Tilemap, { mapWidth: 1, mapHeight: 1, cells: [0], solidTiles: [0] })

    tilemap.oneWayTiles = 'nope' as unknown as number[]

    expect(tilemap.oneWayTiles).toEqual([])
    expect(tilemap.solids().map((solid) => solid.oneWay)).toEqual([false])
    game.dispose()
  })
})

describe('Tilemap scene loading', () => {
  it('loads an inline component and resolves its texture through the registry', async () => {
    const backend = new FakeTextureBackend()
    const game = makeGame(backend)
    loadScene(
      game,
      {
        waicaScene: 3,
        entities: [
          {
            name: 'Map',
            components: [
              {
                type: 'Tilemap',
                props: { texture: 'waica:tiles', mapWidth: 1, mapHeight: 1, cells: [0] },
              },
            ],
          },
        ],
      },
      {
        components: { Tilemap },
        resolveAsset: (uri) => (uri === 'waica:tiles' ? '/tiles.png' : uri),
      },
    )

    expect(game.find('Map')?.get(Tilemap)?.texture).toBe('/tiles.png')
    // The component asks game.assets for exactly what resolveProps gave it (CA-2).
    await game.assets.ready()
    expect(backend.loadCalls).toEqual(['/tiles.png'])
    game.dispose()
  })
})

describe('Tilemap textures through game.assets (CA-5)', () => {
  /** A 2x1 tileset with a 2 px gap: the UVs only come out right once the image's pixel size is known. */
  const spaced = { cols: 2, rows: 1, spacingX: 2, mapWidth: 1, mapHeight: 1, cells: [0] }

  it('rebuilds its geometry from the image size once its texture settles, on a cache hit too', async () => {
    const backend = new FakeTextureBackend()
    backend.imageSize('/tiles.png', 64, 32)
    const game = makeGame(backend)
    const first = game.spawn('Map')
    first.add(Tilemap, { ...spaced, texture: '/tiles.png' })
    // Before the image: cell width from `cols` alone, the whole half.
    expect(geometryOf(first).uvs.slice(0, 4)).toEqual([0, 0, 0.5, 0])

    await game.assets.ready()
    // 64 px wide, 2 px gap, 2 columns: a 31 px cell.
    expect(geometryOf(first).uvs.slice(0, 4)).toEqual([0, 0, 31 / 64, 0])
    expect(backend.loadCalls).toEqual(['/tiles.png'])

    const second = game.spawn('Map-2')
    second.add(Tilemap, { ...spaced, texture: '/tiles.png' })
    await flush()
    expect(backend.loadCalls).toEqual(['/tiles.png'])
    expect(geometryOf(second).uvs.slice(0, 4)).toEqual([0, 0, 31 / 64, 0])
    game.dispose()
  })

  it('ignores a settlement for a texture that is no longer the current one', async () => {
    const backend = new FakeTextureBackend()
    backend.imageSize('/old.png', 64, 32)
    backend.imageSize('/new.png', 128, 32)
    backend.hold('/old.png')
    const game = makeGame(backend)
    const entity = game.spawn('Map')
    const tilemap = entity.add(Tilemap, { ...spaced, texture: '/old.png' })

    tilemap.texture = '/new.png'
    await flush()
    expect(geometryOf(entity).uvs.slice(0, 4)).toEqual([0, 0, 63 / 128, 0])

    backend.release('/old.png')
    await game.assets.ready()
    expect(geometryOf(entity).uvs.slice(0, 4)).toEqual([0, 0, 63 / 128, 0])
    game.dispose()
  })

  it('rebuildMaterial and onDestroy give back the texture they showed, never the cached base', async () => {
    const backend = new FakeTextureBackend()
    const game = makeGame(backend)
    const entity = game.spawn('Map')
    const tilemap = entity.add(Tilemap, { ...spaced, texture: '/tiles.png' })
    await game.assets.ready()
    const nearest = geometryOf(entity).mesh.material.map
    expect(nearest).toMatchObject({ magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter })
    const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

    tilemap.pixelArt = false
    expect(dispose.mock.instances).toEqual([nearest])
    const linear = geometryOf(entity).mesh.material.map
    expect(linear).toMatchObject({ magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter })
    expect(linear?.source).toBe(nearest?.source)

    entity.destroy()
    expect(dispose.mock.instances).toEqual([nearest, linear])
    expect(game.assets.status).toEqual({ pending: 0, loaded: 1, failed: 0 })
    game.dispose()
  })
})

it('shares its texture with the other maps of its image and gives it back without taking it from them (issue #428)', async () => {
  const game = makeGame(new FakeTextureBackend())
  const art = { texture: '/tiles.png', mapWidth: 1, mapHeight: 1, cells: [0] }
  const [first, second] = [game.spawn('Map'), game.spawn('Map-2')]
  const tilemap = first.add(Tilemap, art)
  second.add(Tilemap, art)
  await game.assets.ready()
  const mapOf = (entity: typeof first): THREE.Texture | null => geometryOf(entity).mesh.material.map
  const shared = defined(mapOf(second))
  expect(mapOf(first)).toBe(shared)
  const dispose = vi.spyOn(shared, 'dispose')

  tilemap.pixelArt = false
  expect(mapOf(first)).not.toBe(shared)
  expect(mapOf(second)).toBe(shared)
  tilemap.pixelArt = true
  tilemap.texture = '/other.png'
  first.destroy()
  expect(dispose).not.toHaveBeenCalled()

  second.destroy()
  expect(dispose).toHaveBeenCalledTimes(1)
  game.dispose()
})

it('keeps the very texture it shows when only its color changes: nothing to upload again (issue #428)', async () => {
  const game = makeGame(new FakeTextureBackend())
  const entity = game.spawn('Map')
  const tilemap = entity.add(Tilemap, { texture: '/tiles.png', mapWidth: 1, mapHeight: 1, cells: [0] })
  await game.assets.ready()
  const shown = defined(geometryOf(entity).mesh.material.map)
  const dispose = vi.spyOn(shown, 'dispose')

  tilemap.color = 0x336699

  expect(geometryOf(entity).mesh.material.map).toBe(shown)
  expect(dispose).not.toHaveBeenCalled()
  game.dispose()
})

describe('Tilemap failure rule (CA-4)', () => {
  const spaced = { cols: 2, rows: 1, spacingX: 2, mapWidth: 1, mapHeight: 1, cells: [0] }

  it('drops a texture that fails to load and renders its flat colour again', async () => {
    const backend = new FakeTextureBackend()
    backend.failUrl('/missing.png')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame(backend)
    const entity = game.spawn('Map')
    entity.add(Tilemap, { ...spaced, texture: '/missing.png', color: 0x336699 })
    const { mesh } = geometryOf(entity)
    const shared = mesh.material.map
    expect(shared).toBeInstanceOf(THREE.Texture)
    const dispose = vi.spyOn(defined(shared), 'dispose')
    const versionBefore = mesh.material.version
    expect(mesh.material.color.getHex()).toBe(0xffffff)

    await game.assets.ready()

    expect(mesh.material.map).toBeNull()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(mesh.material.color.getHex()).toBe(0x336699)
    expect(mesh.material.version).toBeGreaterThan(versionBefore)
    // The texture is gone from the component, so destroying it gives nothing back twice.
    entity.destroy()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(game.assets.status).toEqual({ pending: 0, loaded: 0, failed: 1 })
    game.dispose()
  })

  it('ignores a failure for a texture that is no longer the current one', async () => {
    const backend = new FakeTextureBackend()
    backend.hold('/old.png')
    backend.failUrl('/old.png')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame(backend)
    const entity = game.spawn('Map')
    const tilemap = entity.add(Tilemap, { ...spaced, texture: '/old.png', color: 0x336699 })

    tilemap.texture = '/new.png'
    await flush()
    const current = geometryOf(entity).mesh.material.map
    expect(current).toBeInstanceOf(THREE.Texture)

    backend.release('/old.png')
    await game.assets.ready()

    const { mesh } = geometryOf(entity)
    expect(mesh.material.map).toBe(current)
    expect(mesh.material.color.getHex()).toBe(0xffffff)
    game.dispose()
  })
})
