// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { SceneEntityJson } from '@waica/engine'
import { HERO_ART, JUMP_SOUND, renderInspector } from './inspector-test-support'
import type { ArtItem } from './use-project-art'

afterEach(cleanup)

const TREE: ArtItem = { label: 'tree.glb', url: 'blob:tree', uri: 'src/art/tree.glb', path: 'src/art/tree.glb', kind: 'model' }
const ROCK: ArtItem = { label: 'rock.gltf', url: 'blob:rock', uri: 'src/art/rock.gltf', path: 'src/art/rock.gltf', kind: 'model' }

const ART = [HERO_ART, JUMP_SOUND, TREE, ROCK]

function crate(props: Record<string, unknown> = {}): SceneEntityJson {
  return { name: 'Crate', components: [{ type: 'Model', props }] }
}

describe('Model params in the inspector (issue #154 CA-8, CA-9)', () => {
  it('renders src as a select over the project\'s model art only', () => {
    renderInspector({ kind: 'entity', sceneName: 'main', entity: crate({ src: 'src/art/tree.glb' }) }, { art: ART })

    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: /model file/i })
    expect(select.value).toBe('src/art/tree.glb')
    const options = within(select).getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['none (use the shape)', 'tree.glb', 'rock.gltf'])
  })

  it('commits the chosen model, and an empty choice clears it', () => {
    const props = renderInspector({ kind: 'entity', sceneName: 'main', entity: crate() }, { art: ART })
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: /model file/i })

    fireEvent.change(select, { target: { value: 'src/art/rock.gltf' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Crate', 'Model', 'src', 'src/art/rock.gltf')
    fireEvent.change(select, { target: { value: '' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Crate', 'Model', 'src', '')
  })

  it('keeps a saved model that is no longer in the project visible and marked missing', () => {
    renderInspector({ kind: 'entity', sceneName: 'main', entity: crate({ src: 'src/art/gone.glb' }) }, { art: ART })
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: /model file/i })
    expect(select.value).toBe('src/art/gone.glb')
    expect(select.className).toContain('is-missing')
    expect(within(select).getByText(/gone\.glb — missing/)).toBeDefined()
  })

  it('offers shape as a dropdown, color as a picker and size as a number', () => {
    const props = renderInspector({ kind: 'entity', sceneName: 'main', entity: crate({ shape: 'box', color: 0x112233, size: 2 }) }, { art: ART })
    const shape = screen.getByRole<HTMLSelectElement>('combobox', { name: /shape/i })
    expect(within(shape).getAllByRole('option').map((option) => option.textContent)).toEqual(['box', 'sphere', 'plane'])
    fireEvent.change(shape, { target: { value: 'sphere' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Crate', 'Model', 'shape', 'sphere')
    const color = screen.getByLabelText<HTMLInputElement>('Color')
    expect(color.type).toBe('color')
    expect(color.value).toBe('#112233')
  })
})

describe('the copies of a Model in the inspector (issue #482)', () => {
  const copied = (name: string): SceneEntityJson => ({ ...crate({ src: 'src/art/tree.glb', copies: '1 2 3 0 0 0 1 1 1' }), name })

  /** The row that would edit the field, were it shown as any other. */
  const copiesRow = (): HTMLElement | null => screen.queryByText(/^copies( \(mixed\))?$/i, { selector: '.ed-row > span' })

  it('have no row, alone or with other entities selected: nobody edits thousands of numbers by hand', () => {
    renderInspector({ kind: 'entity', sceneName: 'main', space: '3d', entity: copied('Meadow') }, { art: ART })
    expect(screen.getByRole('combobox', { name: /model file/i })).toBeDefined()
    expect(copiesRow()).toBeNull()
    cleanup()

    renderInspector({ kind: 'multi', sceneName: 'main', entities: [copied('Meadow'), copied('Forest')] }, { art: ART })
    expect(screen.getByText('Model')).toBeDefined()
    expect(copiesRow()).toBeNull()
  })
})

describe('the lighter versions of a Model in the inspector (issue #487)', () => {
  it('are added, each a file of the project’s model art and a distance', () => {
    const lighter = [{ src: 'src/art/rock.gltf', from: 40 }]
    const props = renderInspector({ kind: 'entity', sceneName: 'main', entity: crate({ src: 'src/art/tree.glb', lighter }) }, { art: ART })
    const version = within(screen.getByRole('group', { name: 'lighter[0]' }))
    const file = version.getByRole<HTMLSelectElement>('combobox', { name: 'File' })
    expect(file.value).toBe('src/art/rock.gltf')

    fireEvent.change(file, { target: { value: 'src/art/tree.glb' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Crate', 'Model', 'lighter', [{ src: 'src/art/tree.glb', from: 40 }])
    fireEvent.change(version.getByRole('spinbutton', { name: 'From distance' }), { target: { value: '55' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Crate', 'Model', 'lighter', [{ src: 'src/art/rock.gltf', from: 55 }])
    fireEvent.click(screen.getByRole('button', { name: 'Add to Lighter versions' }))
    expect(props.onProp).toHaveBeenLastCalledWith('Crate', 'Model', 'lighter', [...lighter, { src: '', from: 30 }])
  })
})

describe('Model picker (issue #154 CA-15)', () => {
  it('offers only the models validate_project and the build resolve: shipped src/art files and the archetype\'s own', () => {
    const skipped: ArtItem = { ...TREE, label: 'pine.glb', uri: 'src/art/models/pine.glb', path: 'src/art/models/pine.glb', unbuilt: true }
    const inPublic: ArtItem = { ...TREE, label: 'public/oak.glb', uri: 'public/oak.glb', path: 'public/oak.glb' }
    const bundled: ArtItem = { ...TREE, label: 'iso-tree.glb', uri: 'waica:iso-tree', path: 'waica:iso-tree' }
    renderInspector({ kind: 'entity', sceneName: 'main', entity: crate() }, { art: [TREE, skipped, inPublic, bundled] })

    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: /model file/i })
    const options = within(select).getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['none (use the shape)', 'tree.glb', 'iso-tree.glb'])
  })
})

describe('Sun direction in the inspector (issue #154 CA-11)', () => {
  it('edits the direction as X/Y/Z', () => {
    const entity: SceneEntityJson = { name: 'Daylight', components: [{ type: 'Sun', props: { direction: [-1, -2, -1] } }] }
    const props = renderInspector({ kind: 'entity', sceneName: 'main', entity }, { art: ART })

    const [x, y, z] = [
      screen.getByRole('spinbutton', { name: 'Direction x' }),
      screen.getByRole('spinbutton', { name: 'Direction y' }),
      screen.getByRole('spinbutton', { name: 'Direction z' }),
    ]
    expect([x, y, z].map((field) => (field as HTMLInputElement).value)).toEqual(['-1', '-2', '-1'])
    fireEvent.change(z, { target: { value: '0.5' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Daylight', 'Sun', 'direction', [-1, -2, 0.5])
  })
})
