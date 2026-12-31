// @vitest-environment happy-dom
// The sky of a 3D scene in the edit view (issue #481): the scene is drawn with it, its images resolved as the editor serves them.
import { act } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { THREE, type SceneJson } from '@waica/engine'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { installViewportHost, liveGame, mountViewport, removeViewportHost } from './test-viewport'

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d', lighting: { sky: { image: 'src/art/night.png', rotation: 180, intensity: 2 } } },
  camera: { kind: 'perspective', position: [0, 6, 12] },
  entities: [],
}

/** Every url the editor asked the browser for. */
const asked: string[] = []

beforeEach(() => {
  installViewportHost()
  asked.length = 0
  // happy-dom decodes no image.
  vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation((url, onLoad) => {
    const texture = new THREE.Texture<HTMLImageElement>()
    texture.image = document.createElement('img')
    asked.push(String(url))
    onLoad?.(texture)
    return texture
  })
})
afterEach(removeViewportHost)

it("draws edit mode with the scene's sky", async () => {
  const resolveAsset = (uri: string): string => (uri === 'src/art/night.png' ? 'blob:night' : uri)
  const mounted = mountViewport({ scene: SCENE, registry: { components: {}, resolveAsset } })
  const loop = (): ((time: number) => void) | null | undefined => fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop
  await act(() => vi.waitFor(() => expect(loop()).toBeTruthy(), { timeout: 5_000 }))
  const game = liveGame(mounted)
  await act(() => game.assets.ready())
  act(() => defined(loop() ?? undefined, 'the loop of the Viewport')(16))

  expect(game.lighting.sky).toEqual({ image: 'src/art/night.png', faces: null, rotation: 180, intensity: 2 })
  expect(new Set(asked)).toEqual(new Set(['blob:night']))
  expect(game.scene.backgroundNode).toBeTruthy()
  expect([game.scene.backgroundRotation.y, game.scene.backgroundIntensity]).toEqual([Math.PI, 2])
})
