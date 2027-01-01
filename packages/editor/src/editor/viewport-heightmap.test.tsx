// @vitest-environment happy-dom
import { act } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { Model, THREE, type SceneJson } from '@waica/engine'
import { gray16, groundEntity, pngResponse, weightPng } from '../../../engine/src/assets/test-heightmap'
import { meshesUnder } from '../../../engine/src/test-game-3d'
import { GROUND_TEXTURES, groundSamplers } from '../../../engine/src/test-ground-material'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { installViewportHost, liveGame, mountViewport, removeViewportHost } from './test-viewport'

beforeEach(installViewportHost)
afterEach(removeViewportHost)

const scene: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  entities: [groundEntity('Hill', { color: 0x508040, heightmap: '/board/hill.png' })],
}

const hillUrl = (ref: string) => ref === 'public/board/hill.png' ? 'blob:project-hill' : ref

async function drawnGround(mode: 'edit' | 'play', drawing = scene, resolveAsset = hillUrl) {
  const mounted = mountViewport({ scene: drawing, registry: { components: { Model }, resolveAsset }, mode })
  const game = liveGame(mounted)
  await game.assets.ready()
  await vi.waitFor(() => expect(fakeRendering.renderers.filter((renderer) => !renderer.disposed).at(-1)?.loop).toBeTruthy())
  const loop = defined(fakeRendering.renderers.filter((renderer) => !renderer.disposed).at(-1)?.loop)
  act(() => loop(16))
  expect(fakeRendering.draws.at(-1)?.camera).toBe(game.camera)
  const root = defined(game.find('Hill')?.get(Model)?.root)
  expect(root.parent).toBe(game.scene)
  return defined(meshesUnder(root)[0])
}

it('draws the same fitted and lit heightmap through the edit and Play cameras', async () => {
  const png = await gray16([[0, 65535], [0, 65535]])
  const fetch = vi.fn(() => Promise.resolve(pngResponse(png)))
  vi.stubGlobal('fetch', fetch)
  const edit = await drawnGround('edit')
  const play = await drawnGround('play')
  expect(fetch).toHaveBeenCalledWith('blob:project-hill', expect.objectContaining({ redirect: 'error' }))
  expect(edit.geometry.getAttribute('position').array).toEqual(play.geometry.getAttribute('position').array)
  expect(edit.geometry.index?.array).toEqual(play.geometry.index?.array)
  for (const drawn of [edit, play]) {
    expect(drawn.material).toBeInstanceOf(THREE.MeshStandardNodeMaterial)
    expect(drawn.material).toMatchObject({ fog: true, color: new THREE.Color(0x508040) })
    expect(drawn).toMatchObject({ castShadow: true, receiveShadow: true })
  }
})

it.each(['edit', 'play'] as const)('draws all four project textures and their periods in %s', async (mode) => {
  const png = await gray16([[0, 65535], [0, 65535]])
  const paint = await weightPng({ alpha: true })
  const weightMap = 'src/art/paint.png'
  const [base, ...layers] = GROUND_TEXTURES
  const urls = new Map(GROUND_TEXTURES.map(({ texture, texturePeriod }) => [`blob:${texture}`, texturePeriod]))
  const resolveAsset = (ref: string) => ref.startsWith('src/art/') ? `blob:${ref}` : hillUrl(ref)
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(pngResponse(url === `blob:${weightMap}` ? paint : png))))
  const load = vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation((url, loaded) => {
    const result = new THREE.Texture(new Image(defined(urls.get(url)) * 10, 2))
    loaded?.(result)
    return result
  })
  const drawing = { ...scene, entities: [groundEntity('Hill', { ...base, heightmap: '/board/hill.png', groundMaterials: { weightMap, layers } })] }
  const drawn = await drawnGround(mode, drawing, resolveAsset)
  const sampled = groundSamplers(drawn.material)
  expect(sampled.size).toBe(5)
  expect(load.mock.calls.map(([url]) => url)).toEqual(expect.arrayContaining([...urls.keys()]))
  for (const period of urls.values()) {
    const sampledMap = defined([...sampled.keys()].find((texture) => texture.source.getSize(new THREE.Vector3()).x === period * 10))
    expect(sampled.get(sampledMap)).toContain(period)
  }
})
