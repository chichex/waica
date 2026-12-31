// @vitest-environment happy-dom
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)
vi.mock('@monaco-editor/react', async () => (await import('./test-editor-stubs')).monacoStubModule())
vi.mock('./play-runner', async () => (await import('./test-editor-stubs')).playRunnerStubModule())

import { Model, type Game, type PrefabJson, type SceneEntityJson, type SceneJson } from '@waica/engine'
import { defined } from '../../../engine/src/test-support'
import { installEditorDevHook } from '../dev-hook'
import { MemFS } from '../fs/project-fs'
import { placesOf } from './test-copies-brush'
import { installEditorGlobals, LEVEL, MAIN, openEditor, readScene } from './test-editor-harness'
import { installViewportHost, pressAlong, removeViewportHost } from './test-viewport'
import { saveWorkspace } from './workspace'

// The whole Editor with its real viewport (issue #489): only the GPU, Monaco and the play runner are stood in for.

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

const MEADOW_PATH = 'src/objects/meadow.object.json'
const MEADOW: PrefabJson = { waicaPrefab: 1, type: 'object', components: [{ type: 'Model', props: { shape: 'box', size: 0.5 } }] }
const INLINE: SceneEntityJson = { name: 'Meadow', components: MEADOW.components }
const INSTANCE: SceneEntityJson = { name: 'Meadow', prefab: 'objects/meadow' }

const liveGame = (): Game => defined(window.__waicaEditor?.viewportGame(), 'the live Game')
const liveCopies = (): unknown => defined(liveGame().find('Meadow')?.get(Model), 'the Model of the Meadow').copies

/** What the scene file holds of the copies of the Meadow, in its own component or over its prefab's. */
async function savedCopies(fs: MemFS): Promise<unknown> {
  const { entities } = await readScene(fs, MAIN)
  const [meadow] = entities
  return meadow?.overrides?.Model?.copies ?? meadow?.components?.[0]?.props?.copies
}

/** The Editor on a 3D scene that holds only `meadow`, selected; another scene holds it too, beside a Rock. */
async function openOnMeadow(meadow: SceneEntityJson) {
  const scene: SceneJson = { waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective', position: [0, 6, 12], target: [0, 0, 0], fov: 50 }, entities: [meadow] }
  const fs = new MemFS('copies', {
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person', resolution: { mode: 'fill', width: 640, height: 360 }, pixelsPerUnit: 16 }),
    [MAIN]: JSON.stringify(scene),
    [LEVEL]: JSON.stringify({ ...scene, entities: [meadow, { name: 'Rock' }] }),
    [MEADOW_PATH]: JSON.stringify(MEADOW),
  })
  saveWorkspace(fs.name, MAIN, { kind: 'scene', path: MAIN })
  const { user } = openEditor(fs)
  await vi.waitFor(() => expect(liveCopies()).toBe(''))
  await user.click(screen.getByRole('button', { name: /Meadow$/ }))
  return { fs, user, click: (name: string) => user.click(screen.getByRole('button', { name })) }
}

/** One stroke of the armed brush over the ground, from side to side. */
function stroke(): void {
  const canvas = defined(document.querySelector<HTMLElement>('.ed-viewport canvas'), 'the canvas')
  pressAlong(canvas, liveGame(), [[-3, 0, 3], [0, 0, 3], [3, 0, 3]])
  fireEvent.pointerUp(canvas, { pointerId: 1 })
}

/** Waits until the file and the stage both hold `copies`. */
async function settledAt(fs: MemFS, copies: unknown): Promise<void> {
  await vi.waitFor(async () => {
    expect((await savedCopies(fs)) ?? '').toBe(copies)
    expect(placesOf(liveCopies()).length).toBe(placesOf(copies).length)
  }, { timeout: 5_000 })
}

/** What a stroke left in the file. */
async function savedAfterStroke(fs: MemFS, before: unknown): Promise<string> {
  stroke()
  return await vi.waitFor(async () => {
    const copies = await savedCopies(fs)
    if (typeof copies !== 'string' || copies === before) throw new Error('the stroke is not saved yet')
    return copies
  }, { timeout: 5_000 })
}

describe('strokes of the copies brush in the Editor (issue #489)', () => {
  it('to paint and to erase are saved, and each is one step of undo and redo', async () => {
    const { fs, user, click } = await openOnMeadow(INLINE)
    await click('Paint copies')
    const painted = await savedAfterStroke(fs, undefined)
    expect(placesOf(painted).length).toBeGreaterThan(3)
    expect(screen.getByText(`${placesOf(painted).length} copies`)).toBeDefined()

    await click('Erase copies')
    const erased = await savedAfterStroke(fs, painted)
    expect(placesOf(erased).length).toBeLessThan(placesOf(painted).length)

    for (const [keys, copies] of [['{Control>}z{/Control}', painted], ['{Control>}z{/Control}', ''], ['{Control>}y{/Control}', painted], ['{Control>}y{/Control}', erased]] as const) {
      await user.keyboard(keys)
      await settledAt(fs, copies)
    }
  })

  it('is taken back whole after removing all the copies, with undo', async () => {
    const { fs, user, click } = await openOnMeadow(INLINE)
    await click('Paint copies')
    const painted = await savedAfterStroke(fs, undefined)

    await click('Remove all copies')
    await settledAt(fs, '')
    expect(screen.getByText('no copies: it draws one model')).toBeDefined()
    await user.keyboard('{Control>}z{/Control}')
    await settledAt(fs, painted)
  })

  it('over an instance of a prefab are kept in the scene, and the prefab stays as it was', async () => {
    const { fs, click } = await openOnMeadow(INSTANCE)
    const prefab = await fs.readText(MEADOW_PATH)
    await click('Paint copies')
    const painted = await savedAfterStroke(fs, undefined)

    const [meadow] = (await readScene(fs, MAIN)).entities
    expect(meadow).toEqual({ ...INSTANCE, overrides: { Model: { copies: painted } } })
    expect(await fs.readText(MEADOW_PATH)).toBe(prefab)
  })
})

const isArmed = (): boolean => screen.getByRole('button', { name: 'Paint copies' }).getAttribute('aria-pressed') === 'true'

describe('the copies brush that nobody armed where it is (issue #489)', () => {
  it('is put away with a Model that stops taking it, and does not come back once it does', async () => {
    const { user, click } = await openOnMeadow(INLINE)
    await click('Paint copies')
    await user.selectOptions(screen.getByDisplayValue('+ behaviour…'), 'Animator')
    await click('add')
    await screen.findByText(/^no brush/)
    await vi.waitFor(() => expect(liveCopies()).toBe(''))
    stroke()
    expect(liveCopies()).toBe('')

    await user.click(screen.getByRole('button', { name: /Meadow$/ }))
    await user.keyboard('{Control>}z{/Control}')
    await screen.findByRole('button', { name: 'Paint copies' })
    expect(isArmed()).toBe(false)
    await vi.waitFor(() => expect(liveCopies()).toBe(''))
    stroke()
    expect(liveCopies()).toBe('')
  })

  it('is put away when another scene opens, though it has an entity of the same name', async () => {
    const { user, click } = await openOnMeadow(INLINE)
    await click('Paint copies')
    expect(isArmed()).toBe(true)
    await user.selectOptions(screen.getByTitle('Scene to play'), LEVEL)
    await vi.waitFor(() => expect(liveGame().find('Rock')).toBeDefined())
    await user.click(screen.getByRole('button', { name: /Meadow$/ }))
    expect(isArmed()).toBe(false)
    stroke()
    expect(liveCopies()).toBe('')
  })})

describe('the copies brush and a selection of several entities (issue #489)', () => {
  it('is put away when another entity joins the selection, and does not come back when it leaves', async () => {
    const { user, click } = await openOnMeadow(INLINE)
    await user.selectOptions(screen.getByTitle('Scene to play'), LEVEL)
    await vi.waitFor(() => expect(liveGame().find('Rock')).toBeDefined())
    const [meadow, rock] = [/Meadow$/, /Rock$/].map((name) => screen.getByRole('button', { name }))
    await user.click(defined(meadow))
    await click('Paint copies')
    fireEvent.click(defined(rock), { ctrlKey: true })
    fireEvent.click(defined(rock), { ctrlKey: true })
    expect(isArmed()).toBe(false)
  })
})
