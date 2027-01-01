// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import * as THREE from 'three/webgpu'
import { GROUND_FIELDS, gray16, groundEntity, heldResponse, pngResponse, weightPng } from '../assets/test-heightmap.js'
import { FakeTextureBackend } from '../assets/test-helpers.js'
import { Collider } from '../components/collider.js'
import { Model } from '../components/model.js'
import type { Entity } from '../entity.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { meshesUnder, scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { GROUND_TEXTURES, groundSamplers } from '../test-ground-material.js'
import { physicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

use3dTestEnvironment()
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const FLAT = gray16([[65535, 65535], [65535, 65535]])
const paintRef = 'src/art/paint.png'
const buildUrl = (ref: string) => `/assets/build-${ref.split('/').at(-1)}`
const meshOf = (entity: Entity) => defined(meshesUnder(defined(entity.get(Model)?.root))[0])

it.each([false, true])('keeps the existing single-texture material and mesh UVs (matte: %s)', async (matte) => {
  vi.stubGlobal('fetch', vi.fn(async () => pngResponse(await FLAT)))
  const { game } = await physicsFixture([groundEntity('Ground', { texture: '/grass.png', texturePeriod: 2, matte })], {
    components: { Model }, game: { textures: new FakeTextureBackend() },
  })
  const mesh = meshOf(defined(game.find('Ground')))
  expect(mesh.material).toBeInstanceOf(matte ? THREE.MeshLambertNodeMaterial : THREE.MeshStandardNodeMaterial)
  expect(mesh.material).toMatchObject({ colorNode: null, fog: true, color: new THREE.Color(0xffffff) })
  expect(mesh.material).toHaveProperty('map.image.width', 64)
  expect(Array.from(mesh.geometry.getAttribute('uv').array)).toEqual([0, 4, 4, 4, 0, 0, 4, 0])
  game.dispose()
})

it('waits for the painted ground and uses all four build textures with their own periods', async () => {
  const held = heldResponse()
  const fetch = vi.fn(async (url: string) => url.endsWith('build-paint.png') ? held.promise : pngResponse(await FLAT))
  vi.stubGlobal('fetch', fetch)
  const textures = new FakeTextureBackend()
  const { game, registry } = await physicsFixture([], { components: { Model }, game: { textures } })
  const [base, ...layers] = GROUND_TEXTURES
  for (const { texture, texturePeriod } of GROUND_TEXTURES) textures.imageSize(buildUrl(texture), texturePeriod * 10, 16)
  loadScene(game, scene3d([{ name: 'Ground', prefab: 'hill', overrides: { Model: { groundMaterials: { weightMap: paintRef, layers } } } }]), {
    ...registry, resolveAsset: buildUrl, prefabs: { hill: { waicaPrefab: 1, type: 'object', components: [{ type: 'Model', props: { ...GROUND_FIELDS, ...base, matte: true } }] } },
  })
  const ready = game.assets.ready()
  const relief = defined(game.find('Ground'))
  await vi.waitFor(() => expect(relief.get(Collider)?.shape).toBe('mesh'))
  expect(game.assets.status.pending).toBe(1)
  expect(meshOf(relief).material).toMatchObject({ colorNode: null })
  held.release(pngResponse(await weightPng({ depth: 16, alpha: true })))
  await ready
  const sampled = groundSamplers(meshOf(relief).material)
  expect(sampled.size).toBe(5)
  expect(textures.loadCalls).toEqual(GROUND_TEXTURES.map(({ texture }) => buildUrl(texture)))
  expectGroundBuildSamplers(sampled)
  const dispose = vi.fn()
  for (const texture of sampled.keys()) texture.addEventListener('dispose', dispose)
  relief.destroy()
  expect(dispose).toHaveBeenCalledTimes(5)
  game.dispose()
})

function expectGroundBuildSamplers(sampled: ReturnType<typeof groundSamplers>): void {
  const painted = [...sampled.keys()].find((texture) => texture instanceof THREE.DataTexture)
  expect(painted).toMatchObject({
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace, premultiplyAlpha: false,
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, flipY: false, generateMipmaps: false,
    wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, image: { width: 2, height: 2 },
  })
  for (const { texturePeriod } of GROUND_TEXTURES) {
    const map = defined([...sampled.keys()].find((texture) => texture.source.getSize(new THREE.Vector3()).x === texturePeriod * 10))
    expect(sampled.get(map)).toContain(texturePeriod)
  }
}

it.each([false, true])('shares RGB weights between two and four materials without changing either collider (reversed: %s)', async (reverse) => {
  const rgb = await weightPng()
  const fetch = vi.fn(async (url: string) => pngResponse(url.endsWith('/paint.png') ? rgb : await FLAT))
  vi.stubGlobal('fetch', fetch)
  const layers = [{ color: 0x00ff00 }, { color: 0x0000ff }, { color: 0xffffff }]
  const entities: SceneEntityJson[] = [
    groundEntity('Two', { heightmap: '/hill.png', groundMaterials: { weightMap: '/paint.png', layers: layers.slice(0, 1) } }),
    { ...groundEntity('Four', { heightmap: './hill.png', groundMaterials: { weightMap: './paint.png', layers } }), position: [12, 0, 0] },
  ]
  const { game } = await physicsFixture(reverse ? entities.reverse() : entities, { components: { Model } })
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/paint.png'))).toHaveLength(1)
  for (const [name, x] of [['Two', 0], ['Four', 12]] as const) {
    expect(groundSamplers(meshOf(defined(game.find(name))).material).size).toBe(1)
    expect(game.query.ray({ x, y: 8, z: 0 }, { x: 0, y: -1, z: 0 }, 10)?.point.y).toBeCloseTo(2)
  }
  game.dispose()
})

it('falls back to both base materials for one failed weight map and warns once without its resolved URL', async () => {
  const secret = 'https://cdn.example.test/private-build.png?token=secret'
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === secret ? new Response(null, { status: 404 }) : pngResponse(await FLAT)))
  const { game, registry } = await physicsFixture([], { components: { Model }, game: { textures: new FakeTextureBackend() } })
  const groundMaterials = { weightMap: paintRef, layers: [{ color: 0x123456 }] }
  const entities = [groundEntity('Ground', { texture: '/grass.png', groundMaterials }), groundEntity('Other', { color: 0x00ff00, groundMaterials })]
  loadScene(game, scene3d(entities), { ...registry, resolveAsset: (ref) => ref === paintRef ? secret : ref })
  await game.assets.ready()
  const material = (name: string) => meshOf(defined(game.find(name))).material
  expect(material('Ground')).toMatchObject({ colorNode: null })
  expect(material('Ground')).toHaveProperty('map.image.width', 64)
  expect(material('Other')).toMatchObject({ map: null, colorNode: null, color: new THREE.Color(0x00ff00) })
  expect(game.assets.status.failed).toBe(1)
  expect(warn.mock.calls.filter(([message]) => String(message).includes('weight map'))).toEqual([[expect.stringContaining(paintRef)]])
  expect(JSON.stringify(warn.mock.calls)).not.toContain('secret')
  game.dispose()
})
