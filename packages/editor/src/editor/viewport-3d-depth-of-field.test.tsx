// @vitest-environment happy-dom
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import type { SceneJson } from '@waica/engine'
import { FrameDepthOfField } from '../../../engine/src/frame-depth-of-field'
import { viewSnapshot } from '../../../engine/src/runtime-view-snapshot'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { installViewportHost, liveGame, mountViewport, removeViewportHost } from './test-viewport'

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d', post: { depthOfField: {} } },
  camera: { kind: 'perspective', position: [0, 0, 10], target: [0, 0, 0] },
  entities: [],
}

beforeEach(installViewportHost)
afterEach(removeViewportHost)

it('uses the editor aim for preview without changing fixed focus or the scene camera', async () => {
  const adopt = vi.spyOn(FrameDepthOfField.prototype, 'adopt')
  const mounted = mountViewport({ scene: SCENE, showCamera: true, onGridChange: () => {} })
  const loop = () => fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop
  await act(() => vi.waitFor(() => expect(loop()).toBeTruthy()))
  const tick = (time: number): void => act(() => defined(loop() ?? undefined)(time))
  tick(16)
  const game = liveGame(mounted)
  const view = viewSnapshot(game)
  const focus = () => adopt.mock.lastCall?.[0].distance
  expect(focus()).toBeCloseTo(10)
  fireEvent.click(screen.getByTitle('Zoom in'))
  tick(32)
  expect(focus()).toBeCloseTo(8)

  game.post.depthOfField = { focusDistance: 5 }
  fireEvent.click(screen.getByTitle('Zoom in'))
  tick(48)
  expect(focus()).toBe(5)
  expect(viewSnapshot(game)).toEqual(view)
})
