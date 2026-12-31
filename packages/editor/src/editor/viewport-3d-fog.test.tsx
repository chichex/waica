// @vitest-environment happy-dom
// The fog of a 3D scene in the edit view (issue #476): the scene is drawn with it and the editor's own overlays are not.
import { act } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { Collider, PointLight, Sun, type Game, type SceneJson } from '@waica/engine'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { GRID, installViewportHost, liveGame, mountViewport, removeViewportHost } from './test-viewport'

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d', lighting: { fog: { near: 5 } } },
  camera: { kind: 'perspective', position: [0, 6, 12] },
  entities: [
    { name: 'Daylight', components: [{ type: 'Sun' }] },
    { name: 'Lamp', components: [{ type: 'PointLight', props: { distance: 6 } }] },
    { name: 'Table', components: [{ type: 'Collider', props: { shapes: [{ offset: [0, 2, 0] }] } }] },
  ],
}
/** One of every overlay with something to draw over that scene, the Sun selected. */
const OVERLAYS = ['grid-3d', 'selection', 'icon', 'frustum', 'sun-direction', 'light-range', 'collider', 'collider-shapes', 'shadow-sun']

beforeEach(installViewportHost)
afterEach(removeViewportHost)

/** The Game of the edit view over the scene, once it drew a frame. */
async function editedGame(): Promise<Game> {
  const mounted = mountViewport({ scene: SCENE, registry: { components: { Sun, PointLight, Collider } }, selected: 'Daylight', grid: { ...GRID, show: true } })
  const loop = (): ((time: number) => void) | null | undefined => fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop
  await act(() => vi.waitFor(() => expect(loop()).toBeTruthy(), { timeout: 5_000 }))
  act(() => defined(loop() ?? undefined, 'the loop of the Viewport')(16))
  return liveGame(mounted)
}

it("draws edit mode with the scene's fog", async () => {
  const game = await editedGame()
  expect(game.lighting.fog).toEqual({ kind: 'linear', color: null, near: 5, far: 100 })
  expect(game.scene.fogNode).toBeTruthy()
})

it('keeps every overlay out of it, with the wires a Collider gets once its overlay is there', async () => {
  const game = await editedGame()
  const drawn = new Set<string>()
  const foggy = new Set<string>()
  game.scene.traverse((overlay) => {
    if (!overlay.name.startsWith('waica:editor-')) return
    overlay.traverse((object) => {
      if (!('material' in object)) return
      drawn.add(overlay.name)
      for (const material of [object.material].flat()) if ((material as { fog?: boolean }).fog !== false) foggy.add(overlay.name)
    })
  })
  expect([...drawn]).toEqual(expect.arrayContaining(OVERLAYS.map((name) => `waica:editor-${name}`)))
  expect([...foggy]).toEqual([])
})
