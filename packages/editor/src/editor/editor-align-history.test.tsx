// @vitest-environment happy-dom
import { screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SceneJson } from '@waica/engine'
import { defined } from '../../../engine/src/test-support'
import { installEditorGlobals, MAIN, openEditor, project, readScene } from './test-editor-harness'
import { installViewportHost, removeViewportHost, tickViewport } from './test-viewport'
import { saveWorkspace } from './workspace'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)
vi.mock('@monaco-editor/react', async () => (await import('./test-editor-stubs')).monacoStubModule())
vi.mock('./play-runner', async () => (await import('./test-editor-stubs')).playRunnerStubModule())

installEditorGlobals()
beforeEach(installViewportHost)
afterEach(removeViewportHost)

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [2, 3, 12], target: [2, 3, 0] },
  entities: [
    { name: 'Rig', position: [2, 1, 4], rotation: [0, 90, 0], scale: [2, 2, 2] },
    { name: 'Child', parent: 'Rig', position: [1, 2, 3], rotation: [0, 20, 0], scale: [1, 2, 3] },
  ],
}

it('aligns a child in its parent frame and restores both position and rotation in one undo', async () => {
  const fs = project({ [MAIN]: JSON.stringify(SCENE) })
  saveWorkspace(fs.name, MAIN, { kind: 'scene', path: MAIN })
  const { user } = openEditor(fs)
  await screen.findByRole('application', { name: '3D viewport' })
  await tickViewport()
  await user.click(await screen.findByRole('button', { name: /Child$/ }))
  await user.keyboard('v')

  await vi.waitFor(async () => {
    const saved = await readScene(fs, MAIN)
    const child = defined(saved.entities.find(({ name }) => name === 'Child'))
    expect(child.position).toEqual([expect.closeTo(-4, 6), expect.closeTo(1, 6), expect.closeTo(0, 6)])
    expect(child.rotation).toEqual([expect.closeTo(0, 6), expect.closeTo(-90, 6), expect.closeTo(0, 6)])
    expect(child.scale).toEqual([1, 2, 3])
    expect(saved.camera).toEqual(SCENE.camera)
  })

  await user.keyboard('{Control>}z{/Control}')
  await vi.waitFor(async () => expect((await readScene(fs, MAIN)).entities).toEqual(SCENE.entities))
})
