// @vitest-environment happy-dom
import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SceneComponentJson, SceneEntityJson, SceneJson } from '@waica/engine'
import { defined } from '../../../engine/src/test-support'
import { MemFS } from '../fs/project-fs'
import { installEditorGlobals, LEVEL, MAIN, openEditor, readScene, viewportEntities } from './test-editor-harness'
import { saveWorkspace } from './workspace'

vi.mock('./Viewport', async () => (await import('./test-editor-stubs')).viewportStubModule())
vi.mock('@monaco-editor/react', async () => (await import('./test-editor-stubs')).monacoStubModule())
vi.mock('./play-runner', async () => (await import('./test-editor-stubs')).playRunnerStubModule())

installEditorGlobals()

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  entities: [
    { name: 'Knight', position: [0, 0, 0] },
    { name: 'Crate', position: [4, 0, 0], scale: [2, 2, 2] },
  ],
}

async function openOnKnight(scene = SCENE, files: Record<string, string> = {}) {
  const fs = new MemFS('gizmo', {
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'platformer', resolution: { mode: 'fill', width: 640, height: 360 }, pixelsPerUnit: 16 }),
    [MAIN]: JSON.stringify(scene),
    ...files,
  })
  saveWorkspace(fs.name, MAIN, { kind: 'scene', path: MAIN })
  const opened = openEditor(fs)
  await vi.waitFor(() => expect(viewportEntities()).toEqual(['Knight', 'Crate']))
  await opened.user.click(screen.getByRole('button', { name: /Knight$/ }))
  return { fs, ...opened }
}

/** The X, Y and Z fields of an Inspector transform row. */
const fieldsOf = (label: string): string[] =>
  within(defined(screen.getByText(label, { selector: 'span' }).parentElement, `the ${label} row`))
    .getAllByRole<HTMLInputElement>('spinbutton')
    .map((field) => field.value)

describe('a released gizmo drag in the Editor (issue #173 CA-19, CA-21)', () => {
  it('writes every dragged transform, shows it in the Inspector, and one Ctrl+Z undoes the whole drag', async () => {
    const { fs, user } = await openOnKnight()

    await user.click(screen.getByRole('button', { name: 'gizmo drag' }))

    await vi.waitFor(async () => {
      const saved = await readScene(fs, MAIN)
      // setEntityTransform leaves an identity rotation or scale out of the JSON.
      expect(saved.entities.map((entity) => [entity.position, entity.rotation, entity.scale])).toEqual([
        [[1.5, 2, -3], [0, 90, 0], undefined],
        [[3.5, 2, -3], undefined, undefined],
      ])
    })
    expect(fieldsOf('position')).toEqual(['1.5', '2', '-3'])
    expect(fieldsOf('rotation')).toEqual(['0', '90', '0'])

    await user.keyboard('{Control>}z{/Control}')

    await vi.waitFor(async () => {
      const saved = await readScene(fs, MAIN)
      expect(saved.entities).toEqual(SCENE.entities)
    })
    expect(fieldsOf('position')).toEqual(['0', '0', '0'])
  })
})

const PREFAB_PATH = 'src/objects/knight.object.json'
const EDIT = { name: 'Edit in view', exact: true }

function knightScene(entry: Partial<SceneEntityJson>): SceneJson {
  return { ...SCENE, entities: [{ name: 'Knight', position: [0, 0, 0], ...entry }, defined(SCENE.entities[1])] }
}

const CAPSULE = { type: 'Collider', props: { shape: 'capsule', radius: 0.5, height: 1.8, offset: [0, 0, 0] } }

const cases = [
  { handle: 'box', component: { type: 'Collider', props: { size: [1, 1, 1], offset: [0, 0, 0] } }, patch: { size: [2, 3, 4], offset: [0.5, 0, 0] }, field: 'Size x', display: '2', before: '1' },
  { handle: 'radius', component: { type: 'Collider', props: { shape: 'sphere', radius: 0.5 } }, patch: { radius: 0.7 }, field: 'Radius', display: '0.7', before: '0.5' },
  { handle: 'radius', component: CAPSULE, patch: { radius: 0.7 }, field: 'Radius', display: '0.7', before: '0.5' },
  { handle: 'height', component: CAPSULE, patch: { height: 2.5 }, field: 'Height', display: '2.5', before: '1.8' },
  { handle: 'offset', component: CAPSULE, patch: { offset: [0, 2, 0] }, field: 'Offset y', display: '2', before: '0' },
  ...['PointLight', 'SpotLight'].map((type) => ({ handle: 'offset', component: { type, props: { offsetY: 0 } }, patch: { offsetY: 2 }, field: 'y offset', display: '2', before: '0' })),
]

function openComponent(component: SceneComponentJson, instance: boolean) {
  const prefab = JSON.stringify({ waicaPrefab: 1, type: 'object', components: [component] })
  const scene = knightScene(instance ? { prefab: 'objects/knight' } : { components: [component] })
  return openOnKnight(scene, instance ? { [PREFAB_PATH]: prefab } : {}).then((opened) => ({ ...opened, scene, prefab }))
}

const fieldValue = (name: string): string => screen.getByRole<HTMLInputElement>('spinbutton', { name }).value

for (const instance of [false, true]) {
  describe(instance ? 'a prefabricated component' : 'an inline component', () => {
    it.each(cases)('commits $component.type $handle to the Inspector and undoes it in one step', async ({ component, handle, patch, field, before, display }) => {
      const { fs, user, scene, prefab } = await openComponent(component, instance)
      expect(fieldValue(field)).toBe(before)
      await user.click(screen.getByRole('button', EDIT))
      await user.click(screen.getByRole('button', { name: `drag ${handle}` }))
      expect(fieldValue(field)).toBe(display)
      await vi.waitFor(async () => {
        const saved = (await readScene(fs, MAIN)).entities[0]
        if (instance) expect(saved?.overrides).toEqual({ [component.type]: patch })
        else expect(saved?.components?.[0]?.props).toEqual({ ...component.props, ...patch })
      })
      if (instance) expect(await fs.readText(PREFAB_PATH)).toBe(prefab)

      await user.keyboard('{Control>}z{/Control}')
      expect(fieldValue(field)).toBe(before)
      await vi.waitFor(async () => expect((await readScene(fs, MAIN)).entities).toEqual(scene.entities))
    })
  })
}

it('keeps only one mode active; Escape, toggling off and changing selection do not restore the old mode', async () => {
  const { user } = await openOnKnight(knightScene({ components: [CAPSULE, { type: 'PointLight' }, { type: 'SpotLight' }] }))
  const [collider, point, spot] = screen.getAllByRole('button', EDIT)
  await user.click(defined(collider))
  expect(collider?.getAttribute('aria-pressed')).toBe('true')
  await user.click(defined(point))
  expect(collider?.getAttribute('aria-pressed')).toBe('false')
  expect(point?.getAttribute('aria-pressed')).toBe('true')
  await user.keyboard('{Escape}')
  expect(point?.getAttribute('aria-pressed')).toBe('false')
  await user.click(defined(spot))
  await user.click(defined(spot))
  expect(spot?.getAttribute('aria-pressed')).toBe('false')
  await user.click(defined(spot))
  await user.click(screen.getByRole('button', { name: /Crate$/ }))
  expect(screen.queryByRole('button', EDIT)).toBeNull()
  await user.click(screen.getByRole('button', { name: /Knight$/ }))
  expect(screen.queryByRole('button', { ...EDIT, pressed: true })).toBeNull()
})

it('leaves Escape to an open modal: the modal closes and the mode stays', async () => {
  const { user } = await openOnKnight(knightScene({ components: [CAPSULE] }))
  await user.click(screen.getByRole('button', EDIT))
  await user.click(screen.getByRole('button', { name: 'Export' }))
  expect(screen.getByRole('dialog', { name: 'Export' })).toBeTruthy()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog', { name: 'Export' })).toBeNull()
  expect(screen.getByRole('button', EDIT).getAttribute('aria-pressed')).toBe('true')
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', EDIT).getAttribute('aria-pressed')).toBe('false')
})

it('drops the mode on component removal and does not get it back on undo', async () => {
  const { user } = await openComponent(CAPSULE, false)
  await user.click(screen.getByRole('button', EDIT))
  await user.click(screen.getByTitle('Remove component'))
  expect(screen.queryByRole('button', EDIT)).toBeNull()
  await user.keyboard('{Control>}z{/Control}')
  expect(screen.getByRole('button', EDIT).getAttribute('aria-pressed')).toBe('false')
})

it('does not offer component editing in Play even if the entity is selected again', async () => {
  const { user } = await openComponent(CAPSULE, false)
  await user.click(screen.getByRole('button', EDIT))
  await user.click(screen.getByRole('button', { name: /Play$/ }))
  const stop = await screen.findByRole('button', { name: /Stop$/ })
  await user.click(screen.getByRole('button', { name: /Knight$/ }))
  expect(screen.queryByRole('button', EDIT)).toBeNull()
  await user.click(stop)
  expect(screen.getByRole('button', EDIT).getAttribute('aria-pressed')).toBe('false')
})

it('drops the mode when another scene with a same-named entity opens', async () => {
  const scene = knightScene({ components: [CAPSULE] })
  const { user } = await openOnKnight(scene, { [LEVEL]: JSON.stringify(scene) })
  await user.click(screen.getByRole('button', EDIT))
  await user.selectOptions(screen.getByTitle('Scene to play'), LEVEL)
  await vi.waitFor(() => expect(screen.queryByRole('button', EDIT)).toBeNull())
  await user.click(screen.getByRole('button', { name: /Knight$/ }))
  expect(screen.getByRole('button', EDIT).getAttribute('aria-pressed')).toBe('false')
})
