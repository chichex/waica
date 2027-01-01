// @vitest-environment happy-dom
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrefabJson, SceneJson } from '@waica/engine'
import rig from '../../../engine/fixtures/rig.glb?inline'
import { MemFS } from '../fs/project-fs'
import { DEFAULT_EDITOR_VIEW, saveEditorViewSettings } from './editor-view-settings'
import { installEditorGlobals, MAIN, openEditor, viewportEntities } from './test-editor-harness'
import { stubViewportHandle } from './test-editor-stubs'
import { saveWorkspace } from './workspace'

vi.mock('./Viewport', async () => (await import('./test-editor-stubs')).viewportStubModule())
vi.mock('@monaco-editor/react', async () => (await import('./test-editor-stubs')).monacoStubModule())
vi.mock('./play-runner', async () => (await import('./test-editor-stubs')).playRunnerStubModule())

// Issue #297: the Prefab Stage is in the archetype's space, and a 3D one previews the prefab's own blends.

installEditorGlobals()
beforeEach(() => stubViewportHandle.reset())

const HERO_REF = 'characters/hero'
const HERO_PATH = 'src/characters/hero.character.json'
const MOVE = { param: 'speed', points: [{ clip: 'idle', at: 0 }, { clip: 'walk', at: 1 }, { clip: 'jump', at: 2 }] }
const heroWith = (animator: Record<string, unknown> = {}): PrefabJson => ({
  waicaPrefab: 1,
  type: 'character',
  components: [{ type: 'Model', props: { src: 'src/art/rig.glb' } }, { type: 'Animator', props: { initialClip: 'idle', blends: { Move: MOVE }, ...animator } }],
})

/** A file's bytes, from the data URI Vite inlines it as. */
function bytesOf(dataUri: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(dataUri.slice(dataUri.indexOf(',') + 1)), (char) => char.charCodeAt(0))
}

/** A project of `archetype` holding the rigged hero prefab, its Animator's props added to, opened on its Prefab Stage. */
async function openHeroStage(archetype: 'third-person' | 'platformer', animator?: Record<string, unknown>) {
  const scene: SceneJson = { waicaScene: 3, ...(archetype === 'third-person' ? { render: { space: '3d' } } : {}), entities: [] }
  const fs = new MemFS(`prefab-stage-${archetype}`, {
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype, resolution: { mode: 'fill', width: 640, height: 360 }, pixelsPerUnit: 16 }),
    [MAIN]: JSON.stringify(scene),
    [HERO_PATH]: JSON.stringify(heroWith(animator)),
  })
  await fs.writeFile('src/art/rig.glb', bytesOf(rig))
  saveWorkspace(fs.name, MAIN, { kind: 'prefab', ref: HERO_REF })
  const opened = openEditor(fs)
  await vi.waitFor(() => expect(viewportEntities()).toEqual(['hero']))
  return { fs, ...opened }
}

it('saves a prefab edit without adding the stage ground or its preference to the file (issue #528)', async () => {
  saveEditorViewSettings({ ...DEFAULT_EDITOR_VIEW, ground: false })
  const { fs, user } = await openHeroStage('third-person')
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Initial clip' }), 'walk')

  await vi.waitFor(async () => {
    const saved = await fs.readText(HERO_PATH)
    expect(JSON.parse(saved ?? '{}')).toEqual(heroWith({ initialClip: 'walk' }))
  }, { timeout: 3000 })
})

const card = (): HTMLElement => within(screen.getByRole('group', { name: 'Blends' })).getByRole('group', { name: 'Blend Move' })
const slider = (): HTMLElement => within(card()).getByRole('slider', { name: 'Preview speed' })

describe('the Prefab Stage’s space (issue #297)', () => {
  it('shows a 3D archetype’s prefab in a 3D scene, and a 2D archetype’s in a 2D one', async () => {
    const thirdPerson = await openHeroStage('third-person')
    expect(await screen.findByText('viewport space: 3d')).toBeDefined()
    thirdPerson.unmount()

    await openHeroStage('platformer')
    expect(await screen.findByText('viewport space: 2d')).toBeDefined()
  })
})

describe('the blend preview on the Prefab Stage (issue #297)', () => {
  it('previews a 3D prefab’s blend on the prefab itself, writing nothing', async () => {
    const { fs } = await openHeroStage('third-person')
    const before = await fs.readText(HERO_PATH)
    fireEvent.change(await vi.waitFor(() => slider()), { target: { value: '1.5' } })

    expect(slider()).toHaveProperty('disabled', false)
    expect(stubViewportHandle.previews).toEqual([['hero', 'Move', 'speed', 1.5]])
    expect(screen.queryByText(/prefab stage is 2D/)).toBeNull()
    expect(await fs.readText(HERO_PATH)).toBe(before)
  })

  it('says why a 2D archetype’s stage cannot preview, and asks the stage for nothing', async () => {
    await openHeroStage('platformer')

    expect(await vi.waitFor(() => slider())).toHaveProperty('disabled', true)
    expect(within(card()).getByText('A 2D prefab stage has no live Animator to preview on.')).toBeDefined()
    expect(stubViewportHandle.previews).toEqual([])
  })
})

const clipSelect = (): HTMLSelectElement => {
  const select = screen.getByRole('combobox', { name: 'Preview clip' })
  if (!(select instanceof HTMLSelectElement)) throw new Error('expected a select')
  return select
}

describe('the clip preview on the Prefab Stage (issue #297)', () => {
  it('plays a clip of the glb on the prefab, ends it with (none), and gives the stage up to a blend', async () => {
    const { user } = await openHeroStage('third-person')
    await user.selectOptions(await vi.waitFor(() => clipSelect()), 'walk')

    expect(stubViewportHandle.previews).toEqual([['hero', 'walk', undefined, undefined]])
    expect(clipSelect().value).toBe('walk')
    await user.selectOptions(clipSelect(), '')
    expect(stubViewportHandle.stops).toEqual([['hero', 'walk']])

    await user.selectOptions(clipSelect(), 'jump')
    fireEvent.change(slider(), { target: { value: '1' } })
    expect(stubViewportHandle.previews.at(-1)).toEqual(['hero', 'Move', 'speed', 1])
    expect(clipSelect().value).toBe('')
  })

  it('still offers the clips it could read while one of the animation files is unreadable (issue #441)', async () => {
    const { user } = await openHeroStage('third-person', { animationFiles: ['src/art/missing.glb'] })
    const select = await vi.waitFor(() => clipSelect())

    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['(none)', 'idle', 'walk', 'jump'])
    await user.selectOptions(select, 'walk')
    expect(stubViewportHandle.previews).toEqual([['hero', 'walk', undefined, undefined]])
  })

  it('is not offered on a 2D archetype’s stage, where the blend card alone says why', async () => {
    await openHeroStage('platformer')
    // The glb's clips are known (the initial clip's select lists them), so the row would show by now.
    await vi.waitFor(() => expect(screen.getAllByRole('option', { name: 'walk' }).length).toBeGreaterThan(0))

    expect(screen.queryByRole('combobox', { name: 'Preview clip' })).toBeNull()
    expect(screen.getByText('A 2D prefab stage has no live Animator to preview on.')).toBeDefined()
  })
})

