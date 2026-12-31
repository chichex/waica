// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three/webgpu'
import { GROUND_FIELDS, gray16, groundEntity, heightmapPng, heldResponse, pngResponse } from '../assets/test-heightmap.js'
import { FakeTextureBackend } from '../assets/test-helpers.js'
import { Collider } from '../components/collider.js'
import { Model } from '../components/model.js'
import { raycastPick } from '../pointer-raycast.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { meshesUnder, scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { crate, physicsFixture, worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { bodyOf, entityOf, REST, walker } from './test-character-overlap.js'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

use3dTestEnvironment()
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const DOWN = { x: 0, y: -1, z: 0 }
const FLAT = gray16([[65535, 65535], [65535, 65535]])
const ground = (fixture: PhysicsFixture, name = 'Ground') => defined(fixture.game.find(name))
const meshOf = (entity: ReturnType<typeof ground>) => defined(meshesUnder(defined(entity.get(Model)?.root))[0])
const fit = (entities: SceneEntityJson[], options: Parameters<typeof physicsFixture>[1] = {}) =>
  physicsFixture(entities, { components: { Model }, ...options })

function mockPng(bytes: Promise<Uint8Array<ArrayBuffer>>) {
  const fetch = vi.fn(async () => pngResponse(await bytes))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('fixed heightmap collision', () => {
  it('waits for a delayed image on the normal startup path and supports a dynamic body and a character', async () => {
    const held = heldResponse()
    vi.stubGlobal('fetch', vi.fn(() => held.promise))
    const fixture = await fit([groundEntity(), crate('Crate', 5), walker([2, 2 + REST, 0])], { settle: false })
    const ready = fixture.game.assets.ready()
    expect(fixture.game.physics.recordOf(ground(fixture))).toBeUndefined()
    held.release(pngResponse(await FLAT))
    await ready
    expect(ground(fixture).get(Collider)?.shape).toBe('mesh')
    fixture.step(1)
    expect(entityOf(fixture).position.y).toBeCloseTo(2 + REST, 3)
    fixture.step(180)
    expect(fixture.game.find('Crate')?.position.y).toBeCloseTo(2.5, 2)
    fixture.game.dispose()
  })

  it('enters a new scene with a preloaded heightmap and makes contact on its first step after ready', async () => {
    const fetch = mockPng(FLAT)
    const fixture = await fit([])
    const scene = scene3d([groundEntity(), walker([0, 2 + REST, 0])])
    const cdn = 'https://cdn.example.test/assets/hill-build-hash.png'
    const registry = { ...fixture.registry, resolveAsset: () => cdn }
    fixture.game.registerSceneCatalog({ scenes: { hill: scene }, registry })
    await fixture.game.assets.preloadHeightmaps([GROUND_FIELDS.heightmap])
    fixture.game.loadSceneByName('hill')
    await fixture.game.assets.ready()
    fixture.step(1)
    expect(entityOf(fixture).position.y).toBeCloseTo(2 + REST, 3)
    expect(fetch).toHaveBeenCalledExactlyOnceWith(cdn, expect.objectContaining({ redirect: 'error' }))
    fixture.game.dispose()
  })

})

describe('authored ground composition', () => {
  it('creates a fixed collider from code and warns once even for explicitly written defaults', async () => {
    mockPng(FLAT)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fixture = await fit([crate('Crate', 5)])
    const entity = fixture.game.spawn('Ground')
    entity.add(Model, { ...GROUND_FIELDS, shape: 'box', wind: 0 })
    await fixture.game.assets.ready()
    fixture.step(180)
    expect(entity.get(Collider)?.shape).toBe('mesh')
    expect(fixture.game.find('Crate')?.position.y).toBeCloseTo(2.5, 2)
    expect(warn.mock.calls.filter(([message]) => String(message).includes('heightmap ignores'))).toEqual([[expect.stringContaining('shape, wind')]])
    fixture.game.dispose()
  })

  it.each([false, true])('does not replace explicit physics (written before map: %s)', async (first) => {
    mockPng(FLAT)
    const base = groundEntity()
    const own = { type: 'Collider', props: { shape: 'box', size: [3, 2, 3] } }
    const fixture = await fit([{ ...base, components: first ? [own, ...base.components ?? []] : [...base.components ?? [], own] }])
    const entity = ground(fixture)
    expect(entity.components.filter((component) => component instanceof Collider)).toHaveLength(1)
    expect(fixture.game.query.ray({ x: 0, y: 8, z: 0 }, DOWN, 10)?.point.y).toBeCloseTo(1)
    fixture.game.dispose()
  })

})

it('prefers the ground over a prefab Model source and warns once for all ignored drawing options', async () => {
  mockPng(FLAT)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const fixture = await fit([])
  const registry = { ...fixture.registry, prefabs: {
    old: { waicaPrefab: 1 as const, type: 'object' as const, components: [{ type: 'Model', props: { src: '/unused.glb', wind: 1, shape: 'box' } }] },
  } }
  const override = { name: 'Ground', prefab: 'old', overrides: { Model: GROUND_FIELDS } }
  loadScene(fixture.game, scene3d([override]), registry)
  await fixture.game.assets.ready()
  expect(ground(fixture).get(Model)?.handle).toBeNull()
  expect(fixture.game.assets.status.failed).toBe(0)
  expect(fixture.game.query.ray({ x: 0, y: 5, z: 0 }, DOWN, 10)?.point.y).toBeCloseTo(2)
  expect(warn.mock.calls.filter(([message]) => String(message).includes('heightmap ignores'))).toEqual([[expect.stringContaining('src, shape, wind')]])
  fixture.game.dispose()
})

describe('heightmap slopes', () => {
  it('lets a sphere roll downhill', async () => {
    mockPng(gray16([[0, 65535], [0, 65535]]))
    const ball: SceneEntityJson = { name: 'Ball', position: [2, 2.2, 0], components: [{ type: 'Collider', props: { shape: 'sphere' } }, { type: 'RigidBody' }] }
    const fixture = await fit([groundEntity(), ball])
    fixture.step(65)
    const moving = defined(fixture.game.find('Ball'))
    expect(moving.position.x).toBeLessThan(1.5)
    expect(fixture.game.physics.recordOf(moving)?.body.angvel().z).toBeGreaterThan(0.5)
    fixture.game.dispose()
  })

  it.each([[1, true], [3, false]])('respects the character climb limit on a ramp that rises %i units', async (maxHeight, climbs) => {
    const profile = [0, 0, 0, 0, 0, 65535, 65535, 65535, 65535]
    mockPng(gray16([profile, profile]))
    const fixture = await fit([groundEntity('Ground', { maxHeight }), walker([-2, REST, 0], {}, { maxSlope: 50, stepHeight: 0 })])
    bodyOf(fixture).desiredVelocity = { x: 2, z: 0 }
    fixture.step(120)
    const { x, y } = entityOf(fixture).position
    if (climbs) {
      expect(x).toBeGreaterThan(1.2)
      expect(y).toBeCloseTo(REST + maxHeight, 2)
    } else {
      expect(x).toBeLessThan(0.5)
      expect(y).toBeLessThan(REST + 0.5)
    }
    fixture.game.dispose()
  })
})

it('uses the same translated surface for drawing, picking, rays and sweeps under a transformed parent', async () => {
  mockPng(gray16([[0, 65535], [0, 65535]]))
  const parent: SceneEntityJson = { name: 'Parent', position: [4, 3, -2], rotation: [25, 65, 0], scale: [3, 0.5, 2] }
  const fixture = await fit([parent, { ...groundEntity(), parent: 'Parent', position: [1, 1, 0] }])
  defined(fixture.game.find('Parent')).position.x += 3
  fixture.step(1)
  const entity = ground(fixture)
  const { x, y, z } = entity.position
  const origin = { x: x + 2, y: y + 10, z }
  const camera = new THREE.PerspectiveCamera()
  camera.position.copy(origin)
  camera.lookAt(origin.x, y, z)
  const lens = { nx: 0.5, ny: 0.5 }
  const visual = raycastPick(camera, lens, fixture.game.entities)
  const ray = fixture.game.query.ray(origin, DOWN, 15)
  const cast = fixture.game.query.cast({ shape: 'sphere', radius: 0.1, center: origin }, DOWN, 15)
  expect(visual?.entity).toBe(entity)
  expect(visual?.point.y).toBeCloseTo(y + 1.5)
  expect(ray?.point.y).toBeCloseTo(defined(visual).point.y)
  expect(cast?.point.y).toBeCloseTo(y + 1.5, 1)
  expect(ray?.collider).toBe(entity.get(Collider))
  expect(cast?.collider.shape).toBe('mesh')
  expect(meshOf(entity).getWorldPosition(new THREE.Vector3()).toArray()).toEqual([x, y, z])
  const nearer = fixture.game.spawn('Nearer')
  nearer.position.set(origin.x, y + 4, z)
  nearer.add(Model)
  expect(raycastPick(camera, lens, fixture.game.entities)?.entity).toBe(nearer)
  fixture.game.dispose()
})

it('shares the read, not the geometry, material or world-space repeat of two terrains', async () => {
  const fetch = mockPng(FLAT)
  const textures = new FakeTextureBackend()
  const fixture = await fit([
    groundEntity('Ground', { heightmap: 'hill.png', texture: 'grass.png', texturePeriod: 2 }),
    { ...groundEntity('Other', { heightmap: './hill.png', texture: 'sand.png', texturePeriod: 4, width: 12, length: 16, maxHeight: 5 }), position: [20, 0, 0] },
  ], { game: { textures } })
  const first = meshOf(ground(fixture))
  const other = meshOf(ground(fixture, 'Other'))
  const uv = (mesh: typeof first) => Array.from(defined(mesh.geometry.getAttribute('uv')).array)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(textures.loadCalls).toEqual(['grass.png', 'sand.png'])
  expect(first.material).not.toBe(other.material)
  expect(uv(first)).toEqual([0, 4, 4, 4, 0, 0, 4, 0])
  expect(uv(other)).toEqual([0, 4, 3, 4, 0, 0, 3, 0])
  ground(fixture).destroy()
  expect(fixture.game.query.ray({ x: 20, y: 10, z: 0 }, DOWN, 10)?.point.y).toBeCloseTo(5)
  expect(uv(other)).toEqual([0, 4, 3, 4, 0, 0, 3, 0])
  fixture.game.dispose()
})

it('does not revive an unloaded terrain when the PNG arrives, and disposes the next instance on unload', async () => {
  const waiting = heldResponse()
  vi.stubGlobal('fetch', vi.fn(() => waiting.promise))
  const fixture = await fit([groundEntity()], { settle: false })
  const { game, registry } = fixture
  const oldRoot = defined(ground(fixture).get(Model)?.root)
  loadScene(game, scene3d([]), registry)
  waiting.release(pngResponse(await FLAT))
  await game.assets.ready()
  expect(oldRoot.children).toHaveLength(0)
  expect(oldRoot.parent).toBeNull()
  expect(worldOf(game).raw.bodies.len()).toBe(0)
  loadScene(game, scene3d([groundEntity()]), registry)
  await game.assets.ready()
  const mesh = meshOf(ground(fixture))
  const disposed = vi.fn()
  mesh.geometry.addEventListener('dispose', disposed)
  loadScene(game, scene3d([]), registry)
  expect(disposed).toHaveBeenCalledTimes(1)
  expect(mesh.parent).toBeNull()
  game.dispose()
})

it('waits for the decorative texture even when the heightmap was already in the cache', async () => {
  mockPng(FLAT)
  const textures = new FakeTextureBackend()
  textures.hold('grass.png')
  const fixture = await fit([], { game: { textures } })
  await fixture.game.assets.preloadHeightmaps([GROUND_FIELDS.heightmap])
  loadScene(fixture.game, scene3d([groundEntity('Ground', { texture: 'grass.png' })]), fixture.registry)
  expect(fixture.game.assets.status.pending).toBe(1)
  const ready = fixture.game.assets.ready()
  textures.release('grass.png')
  await ready
  expect(fixture.game.assets.status.pending).toBe(0)
  expect(ground(fixture).get(Collider)?.shape).toBe('mesh')
  fixture.game.dispose()
})

it('identifies transport failures by their written references, not the resolved paths or thrown errors', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const secret = '/assets/private-build.png?token=secret'
  const textures = new FakeTextureBackend()
  textures.failUrl(secret)
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`failed: ${secret}`)))
  const { game, registry } = await fit([], { game: { textures } })
  loadScene(game, scene3d([groundEntity('Ground', { texture: 'src/art/grass.png' })]), { ...registry, resolveAsset: () => secret })
  await game.assets.ready()
  expect(game.assets.status.failed).toBe(2)
  const log = JSON.stringify(warn.mock.calls)
  expect(log).toContain('src/art/hill.png')
  expect(log).toContain('src/art/grass.png')
  expect(log).not.toContain(secret)
  game.dispose()
})

it('rejects a 514-sample side and never fetches an authored external URL, even on preload', async () => {
  const fetch = mockPng(heightmapPng({ width: 514, height: 2 }))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const fixture = await fit([groundEntity(), groundEntity('External', { heightmap: 'https://secret.example/hill.png' })])
  await fixture.game.assets.preloadHeightmaps(['https://secret.example/hill.png'])
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fixture.game.assets.status.failed).toBe(2)
  expect(ground(fixture).get(Model)?.root?.children).toHaveLength(0)
  expect(JSON.stringify(warn.mock.calls)).not.toContain('secret.example')
  fixture.game.dispose()
})
