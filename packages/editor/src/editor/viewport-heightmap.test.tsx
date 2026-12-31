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
import { gray16, groundEntity, pngResponse } from '../../../engine/src/assets/test-heightmap'
import { meshesUnder } from '../../../engine/src/test-game-3d'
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

async function drawnGround(mode: 'edit' | 'play') {
  const resolveAsset = (ref: string) => ref === 'public/board/hill.png' ? 'blob:project-hill' : ref
  const mounted = mountViewport({ scene, registry: { components: { Model }, resolveAsset }, mode })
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
