// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ParamSpec, SceneEntityJson } from '@waica/engine'
import { defined } from '../../../engine/src/test-support'
import { renderInspector } from './inspector-test-support'
import { PropRow } from './inspector/PropRow'

// Issue #472: the rows of a `kind: 'list'` param, a Collider's extra shapes.

afterEach(cleanup)

const solid = (props: Record<string, unknown>, name = 'Table'): SceneEntityJson => ({ name, components: [{ type: 'Collider', props }] })

/** The inspector of an entity whose Collider has those props. */
const inspect = (props: Record<string, unknown>) => renderInspector({ kind: 'entity', entity: solid(props), sceneName: 'main', space: '3d' })

const item = (index: number): HTMLElement => screen.getByRole('group', { name: `shapes[${index}]` })
const addButton = (): HTMLElement => screen.getByRole('button', { name: 'Add to Extra Shapes' })

/** The labels of the rows of an item, but the first, which names it. */
const rowsOf = (index: number): string[] =>
  ['Shape', 'Size', 'Radius', 'Height', 'Offset', 'Rotation'].filter((label) => within(item(index)).queryByText(label, { selector: 'span' }) !== null)

const TOP = { shape: 'cylinder', radius: 1, height: 0.1 }
const LEG = { size: [0.2, 1, 0.2], offset: [1, 0, 1] }

describe('the extra shapes of a Collider', () => {
  it('are none until one is added, which is written whole', () => {
    const props = inspect(TOP)
    expect(screen.queryByRole('group', { name: 'shapes[0]' })).toBeNull()

    fireEvent.click(addButton())

    expect(props.onProp.mock.calls).toEqual([
      ['Table', 'Collider', 'shapes', [{ shape: 'box', size: [1, 1, 1], radius: 0.5, height: 1.8, offset: [0, 0, 0], rotation: [0, 0, 0] }]],
    ])
  })

  it('are added after the ones there are, and removed one by one', () => {
    const props = inspect({ ...TOP, shapes: [LEG, { shape: 'sphere' }] })

    fireEvent.click(addButton())
    expect(props.onProp).toHaveBeenLastCalledWith('Table', 'Collider', 'shapes', [LEG, { shape: 'sphere' }, expect.objectContaining({ shape: 'box' })])

    fireEvent.click(screen.getByRole('button', { name: 'Remove shapes[0]' }))
    expect(props.onProp).toHaveBeenLastCalledWith('Table', 'Collider', 'shapes', [{ shape: 'sphere' }])
    expect(props.onProp).toHaveBeenCalledTimes(2)
  })

  it('are edited one field at a time, and the rest stays as it was written', () => {
    const props = inspect({ ...TOP, shapes: [{ shape: 'sphere' }, LEG] })

    fireEvent.change(within(item(1)).getByRole('spinbutton', { name: 'Offset y' }), { target: { value: '-0.5' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Table', 'Collider', 'shapes', [{ shape: 'sphere' }, { ...LEG, offset: [1, -0.5, 1] }])

    fireEvent.change(within(item(1)).getByRole('spinbutton', { name: 'Rotation z' }), { target: { value: '45' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Table', 'Collider', 'shapes', [{ shape: 'sphere' }, { ...LEG, rotation: [0, 0, 45] }])

    fireEvent.change(within(item(0)).getByRole('combobox', { name: 'Shape' }), { target: { value: 'capsule' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Table', 'Collider', 'shapes', [{ shape: 'capsule' }, LEG])
  })
})

describe('the rows of an extra shape', () => {
  it('are its place and the sizes its shape reads', () => {
    inspect({ ...TOP, shapes: [{}, { shape: 'sphere' }, { shape: 'capsule' }, { shape: 'cylinder' }] })

    expect(rowsOf(0)).toEqual(['Shape', 'Size', 'Offset', 'Rotation'])
    expect(rowsOf(1)).toEqual(['Shape', 'Radius', 'Offset', 'Rotation'])
    expect(rowsOf(2)).toEqual(['Shape', 'Radius', 'Height', 'Offset', 'Rotation'])
    expect(rowsOf(3)).toEqual(['Shape', 'Radius', 'Height', 'Offset', 'Rotation'])
    const options = within(within(item(0)).getByRole('combobox', { name: 'Shape' })).getAllByRole('option').map(({ textContent }) => textContent)
    expect(options).toEqual(['box', 'sphere', 'capsule', 'cylinder'])
  })

  it.each([[null], [7], [[1, 2]]])('of an item that is %j are those of a new one, and an edit makes it a shape', (bad) => {
    const props = inspect({ ...TOP, shapes: [LEG, bad] })
    expect(rowsOf(1)).toEqual(['Shape', 'Size', 'Offset', 'Rotation'])

    fireEvent.change(within(item(1)).getByRole('spinbutton', { name: 'Size x' }), { target: { value: '2' } })

    expect(props.onProp).toHaveBeenLastCalledWith('Table', 'Collider', 'shapes', [LEG, { size: [2, 1, 1] }])
  })

  it('are none for a value that is no list', () => {
    inspect({ ...TOP, shapes: 'legs' })

    expect(screen.queryByRole('group', { name: 'shapes[0]' })).toBeNull()
    expect(addButton()).toBeDefined()
  })
})

it('a list of another component shows every field of its items, though they are named as those of a shape', () => {
  const spec: ParamSpec = {
    kind: 'list',
    item: { params: { shape: { label: 'Shape', options: ['box', 'sphere'] }, radius: { label: 'Radius' }, height: { label: 'Height' } }, value: { shape: 'box', radius: 1, height: 2 } },
  }
  render(createElement(PropRow, { label: 'shapes', value: [{}, { shape: 'sphere' }], spec, onChange: vi.fn() }))

  expect(rowsOf(0)).toEqual(['Shape', 'Radius', 'Height'])
  expect(rowsOf(1)).toEqual(['Shape', 'Radius', 'Height'])
})

describe('the extra shapes beside the other params', () => {
  it('are not written by an edit of another param', () => {
    const props = inspect(TOP)

    fireEvent.change(defined(screen.getAllByRole('spinbutton', { name: 'Offset x' })[0]), { target: { value: '3' } })

    expect(props.onProp.mock.calls).toEqual([['Table', 'Collider', 'offset', [3, 0, 0]]])
  })

  it('of several entities are compared field by field and written to all', () => {
    const both = (second: unknown) => renderInspector({ kind: 'multi', sceneName: 'main', entities: [solid({ ...TOP, shapes: [LEG] }, 'A'), solid({ ...TOP, shapes: second }, 'B')] })
    const props = both([{ ...LEG, size: [...LEG.size] }])
    expect(screen.getByText('Extra Shapes', { selector: 'span' })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Remove shapes[0]' }))
    expect(props.onMultiProp).toHaveBeenLastCalledWith(['A', 'B'], 'Collider', 'shapes', [])
    cleanup()

    both([{ ...LEG, size: [0.2, 1, 0.3] }])
    expect(screen.getByText('Extra Shapes (mixed)', { selector: 'span' })).toBeDefined()
  })
})
