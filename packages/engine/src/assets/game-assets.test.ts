// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three'
import * as engine from '../index.js'
import { Game, type SceneJson, type SceneRegistry } from '../index.js'
import { Model } from '../components/model.js'
import { Sprite } from '../components/sprite.js'
import { meshesUnder, scene3d } from '../test-game-3d.js'
import { lastFakeRenderer, resetFakeRendering, fakeRendering } from '../test-renderer.js'
import { serveRig } from '../test-rig.js'
import { BASIS_FILES, PANEL_FILES, stubDecoderWorkers } from './test-compressed-rigs.js'
import { FakeTextureBackend, flush } from './test-helpers.js'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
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

const ART: Record<string, string> = {
  'waica:crate': '/art/crate.png',
  'waica:tree': '/art/tree.png',
  'waica:hero': '/art/hero.png',
  'waica:rock': '/art/rock.png',
}

function sprite(name: string, texture: string): SceneJson['entities'][number] {
  return { name, components: [{ type: 'Sprite', props: { texture } }] }
}

/** main: three crates, a tree and the hero; cave: the hero and a rock (a subset plus one). */
const MAIN: SceneJson = {
  waicaScene: 3,
  entities: [
    sprite('Crate-1', 'waica:crate'),
    sprite('Crate-2', 'waica:crate'),
    sprite('Crate-3', 'waica:crate'),
    sprite('Tree', 'waica:tree'),
    sprite('Player', 'waica:hero'),
  ],
}
const CAVE: SceneJson = {
  waicaScene: 3,
  entities: [sprite('Player', 'waica:hero'), sprite('Rock', 'waica:rock')],
}
const REGISTRY: SceneRegistry = {
  components: { Sprite },
  resolveAsset: (uri) => ART[uri] ?? uri,
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('game.assets (CA-1)', () => {
  it('exists from construction, before any scene, and the entry exports AssetLoader', () => {
    const game = makeGame()

    expect(game.assets).toBeInstanceOf(engine.AssetLoader)
    expect(game.assets.status).toEqual({ pending: 0, loaded: 0, failed: 0 })
    game.dispose()
  })

  it('routes every load of a Game through GameOptions.textures, independently per Game', async () => {
    const first = new FakeTextureBackend()
    const second = new FakeTextureBackend()
    const one = makeGame(first)
    const two = makeGame(second)

    one.assets.texture('/art/crate.png')
    await one.assets.ready()

    expect(first.loadCalls).toEqual(['/art/crate.png'])
    expect(second.loadCalls).toEqual([])
    expect(one.assets.status).toEqual({ pending: 0, loaded: 1, failed: 0 })
    expect(two.assets.status).toEqual({ pending: 0, loaded: 0, failed: 0 })

    two.assets.texture('/art/crate.png')
    await two.assets.ready()
    expect(second.loadCalls).toEqual(['/art/crate.png'])
    expect(first.loadCalls).toEqual(['/art/crate.png'])
    one.dispose()
    two.dispose()
  })
})

describe('game.assets.preload through the scene catalog (CA-7)', () => {
  it('is identity before registerSceneCatalog and resolves through the catalog afterwards', async () => {
    const backend = new FakeTextureBackend()
    const game = makeGame(backend)

    await game.assets.preload(['waica:crate'])
    expect(backend.loadCalls).toEqual(['waica:crate'])

    game.registerSceneCatalog({ scenes: { main: MAIN, cave: CAVE }, registry: REGISTRY })
    await game.assets.preload(['waica:tree', '/already/resolved.png'])
    expect(backend.loadCalls).toEqual(['waica:crate', '/art/tree.png', '/already/resolved.png'])
    game.dispose()
  })
})

describe('keep-all across scenes, disposed with the Game (CA-6)', () => {
  it('never re-requests art on main → cave → main and loads one URL per textured prefab', async () => {
    const backend = new FakeTextureBackend()
    const game = makeGame(backend)
    game.registerSceneCatalog({ scenes: { main: MAIN, cave: CAVE }, registry: REGISTRY })

    game.loadSceneByName('main')
    await game.assets.ready()
    // Five textured entities, three distinct URLs: one load per URL, not per instance.
    expect(backend.loadCalls).toEqual(['/art/crate.png', '/art/tree.png', '/art/hero.png'])
    expect(game.assets.status).toEqual({ pending: 0, loaded: 3, failed: 0 })

    game.loadSceneByName('cave')
    await game.assets.ready()
    // The hero is a cache hit; only the rock is new.
    expect(backend.loadCalls).toEqual(['/art/crate.png', '/art/tree.png', '/art/hero.png', '/art/rock.png'])
    expect(game.assets.status).toEqual({ pending: 0, loaded: 4, failed: 0 })

    game.loadSceneByName('main')
    await game.assets.ready()
    // The return trip issues no backend call: crate and tree, used only by main, stayed loaded.
    expect(backend.loadCalls).toHaveLength(4)
    expect(game.assets.status).toEqual({ pending: 0, loaded: 4, failed: 0 })

    game.unloadScene()
    expect(game.assets.status).toEqual({ pending: 0, loaded: 4, failed: 0 })
    game.dispose()
  })
})

describe('a model that does not load is named by its file (issue #477)', () => {
  const FILE = 'src/art/rock.glb'
  const REQUIRES_MOSS = JSON.stringify({ asset: { version: '2.0' }, extensionsUsed: ['ACME_moss'], extensionsRequired: ['ACME_moss'] })
  const PROBLEM = 'requires a glTF extension the engine does not support: "ACME_moss"'

  /** What the console warned of the assets once `use` asked a Game, whose files all require the extension, for one. */
  async function warned(url: string, use: (game: Game, registry: SceneRegistry) => unknown): Promise<string[]> {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(REQUIRES_MOSS, { status: 200 })))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    const registry: SceneRegistry = { components: { Model }, resolveAsset: (uri) => (uri === FILE ? url : uri) }
    game.registerSceneCatalog({ scenes: {}, registry })
    await use(game, registry)
    await game.assets.ready()
    game.dispose()
    return warn.mock.calls.map((call) => call.map(String).join(' '))
  }

  const inScene = (game: Game, registry: SceneRegistry): void =>
    engine.loadScene(game, scene3d([{ name: 'Rock', components: [{ type: 'Model', props: { src: FILE } }] }]), registry)
  const preloaded = (game: Game): Promise<void> => game.assets.preload([FILE])

  it.each([
    ['a Model, over a blob: url', 'blob:http://localhost/0b5e', inScene],
    ['preload(), over a blob: url', 'blob:http://localhost/7c1d', preloaded],
    ['a Model, over a data: url', 'data:model/gltf-binary;base64,Z2xURg==', inScene],
  ] as const)('by %s', async (_name, url, use) => {
    expect(await warned(url, use)).toEqual([`[waica] assets: failed to load "${FILE}" Error: "${FILE}" ${PROBLEM}`])
  })

  it('without the content of a data: url that came from no file', async () => {
    const said = await warned('unused', (game) => game.assets.model('data:model/gltf+json;base64,e30='))
    expect(said).toEqual([`[waica] assets: failed to load "data:model/gltf+json;base64" Error: "data:model/gltf+json;base64" ${PROBLEM}`])
  })
})

describe('a glb with KTX2 textures in a Game with no `models` of its own (issue #483)', () => {
  afterEach(resetFakeRendering)

  /** A Game whose renderer is still initializing. */
  function startingGame(): Game {
    fakeRendering.init = 'pending'
    serveRig({ ...PANEL_FILES, ...BASIS_FILES })
    stubDecoderWorkers()
    return makeGame()
  }
  const formatOf = (root: THREE.Object3D): unknown =>
    meshesUnder(root).map(({ material }) => (material as THREE.MeshStandardMaterial).map?.format)

  it('waits for the renderer to ask it for its formats, and a plain glb does not', async () => {
    const game = startingGame()
    const renderer = lastFakeRenderer()
    renderer.features.add('texture-compression-bc')
    const asked = vi.spyOn(renderer, 'hasFeature')

    await expect(game.assets.model('/rig.glb').settled).resolves.toBe('loaded')
    const panel = game.assets.model('/panel-uastc.glb')
    await flush()
    expect(asked).not.toHaveBeenCalled()
    expect(game.assets.status.pending).toBe(1)

    renderer.resolveInit('webgpu')
    await expect(panel.settled).resolves.toBe('loaded')
    expect(formatOf(panel.root)).toEqual([THREE.RGBA_BPTC_Format])
    game.dispose()
  })

  it('has them decoded to plain ones when the renderer cannot initialize', async () => {
    const game = startingGame()
    const panel = game.assets.model('/panel-uastc.glb')
    lastFakeRenderer().rejectInit(new Error('no GPU'))

    await expect(panel.settled).resolves.toBe('loaded')
    expect(formatOf(panel.root)).toEqual([THREE.RGBAFormat])
    game.dispose()
  })
})

it.each([true, false])('dispose() with render.batch %s disposes one texture per image and pixelArt and every base exactly once, and zeroes the status (CA-6, issues #77 and #428)', async (batch) => {
  const backend = new FakeTextureBackend()
  const game = makeGame(backend)
  const main: SceneJson = { ...MAIN, render: { batch } }
  game.registerSceneCatalog({ scenes: { main, cave: CAVE }, registry: REGISTRY })
  game.loadSceneByName('main')
  await game.assets.ready()
  const mapped = game.entities.map(
    (entity) => (entity.node.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.map,
  )
  // Five sprites over three images (crate, tree, hero), all with one pixelArt: one shared texture each.
  const clones = [...new Set(mapped)]
  expect(mapped).toHaveLength(5)
  expect(clones).toHaveLength(3)
  const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

  game.dispose()

  const disposed = dispose.mock.instances as THREE.Texture[]
  // Three shared textures plus three bases (one per URL).
  expect(disposed).toHaveLength(6)
  for (const clone of clones) expect(disposed.filter((texture) => texture === clone)).toHaveLength(1)
  const bases = disposed.filter((texture) => !clones.includes(texture))
  expect(bases).toHaveLength(3)
  expect(new Set(bases.map((texture) => texture.source)).size).toBe(3)
  expect(game.assets.status).toEqual({ pending: 0, loaded: 0, failed: 0 })
})
