// @vitest-environment happy-dom
import { screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)
vi.mock('@monaco-editor/react', async () => (await import('./test-editor-stubs')).monacoStubModule())
vi.mock('./play-runner', async () => (await import('./test-editor-stubs')).playRunnerStubModule())

import type { PrefabJson } from '@waica/engine'
import { rigBytes } from '../../../engine/src/test-rig'
import { defined } from '../../../engine/src/test-support'
import { installEditorDevHook } from '../dev-hook'
import { MemFS } from '../fs/project-fs'
import { installEditorGlobals, MAIN, openEditor } from './test-editor-harness'
import { installViewportHost, removeViewportHost, tickViewport } from './test-viewport'
import { STAGE_GROUND_NAME } from './viewport-3d-stage'
import { saveWorkspace } from './workspace'

installEditorGlobals()
let uninstallHook = (): void => {}
beforeEach(() => {
  installViewportHost()
  uninstallHook = installEditorDevHook(() => {})
})
afterEach(() => {
  uninstallHook()
  removeViewportHost()
})

const HERO_PATH = 'src/characters/hero.character.json'
const RIG_PATH = 'src/art/rig.glb'
const hero = (initialClip: string): PrefabJson => ({
  waicaPrefab: 1,
  type: 'character',
  components: [{ type: 'Model', props: { src: RIG_PATH } }, { type: 'Animator', props: { initialClip } }],
})

it('saves only the prefab edit while its real 3D stage shows the ground (issue #528)', async () => {
  const fs = new MemFS('prefab-ground', {
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person', resolution: { mode: 'fill', width: 640, height: 360 }, pixelsPerUnit: 16 }),
    [MAIN]: JSON.stringify({ waicaScene: 3, render: { space: '3d' }, entities: [] }),
    [HERO_PATH]: JSON.stringify(hero('idle')),
  })
  await fs.writeFile(RIG_PATH, new Uint8Array(rigBytes()))
  saveWorkspace(fs.name, MAIN, { kind: 'prefab', ref: 'characters/hero' })
  const { user } = openEditor(fs)
  await screen.findByRole('button', { name: 'Show ground', pressed: true })
  await tickViewport()
  const game = defined(window.__waicaEditor?.viewportGame())
  expect(game.space).toBe('3d')
  expect(game.scene.getObjectByName(STAGE_GROUND_NAME)?.visible).toBe(true)

  await user.selectOptions(await screen.findByRole('combobox', { name: 'Initial clip' }), 'walk')
  await vi.waitFor(async () => {
    const saved = defined(await fs.readText(HERO_PATH))
    expect(JSON.parse(saved)).toEqual(hero('walk'))
  }, { timeout: 3000 })
})
