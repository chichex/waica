// @vitest-environment happy-dom
import { act } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) => (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { SceneJson } from '@waica/engine'
import { defined } from '../../../engine/src/test-support'
import { entityComponentHandlers } from './inspector-entity-handlers'
import { removeViewportHost } from './test-viewport'
import { current, openShadowEditor, readShadowScene, resetShadowEditor } from './test-shadow-editor'

beforeEach(resetShadowEditor)
afterEach(removeViewportHost)

const FLAT: SceneJson = { waicaScene: 3, entities: [{ name: 'Lamp', prefab: 'objects/lamp' }] }

// The scene inspector's Pixel-perfect toggle (ADR 0040): the live Game reads render.pixelPerfect only as the scene
// loads, so the edit must rebuild the stage, as projection, batching, lighting and Post Effects do.
it('applies the Pixel-perfect toggle to the live viewport, on and back off', async () => {
  const { fs } = await openShadowEditor(FLAT, {}, { prefabType: 'Sun' })
  const before = defined(current?.viewport()?.game())
  expect(before.pixelFrame.active).toBe(false)

  act(() => { entityComponentHandlers(defined(current).core, defined(current).viewport).onRenderProp('pixelPerfect', true) })
  await vi.waitFor(() => expect(current?.viewport()?.game()?.pixelFrame.active).toBe(true))
  await vi.waitFor(async () => expect((await readShadowScene(fs)).render).toEqual({ pixelPerfect: true }))

  act(() => { entityComponentHandlers(defined(current).core, defined(current).viewport).onRenderProp('pixelPerfect', undefined) })
  await vi.waitFor(() => expect(current?.viewport()?.game()?.pixelFrame.active).toBe(false))
})
