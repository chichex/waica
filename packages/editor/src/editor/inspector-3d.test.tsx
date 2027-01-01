// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PrefabJson, SceneCameraJson, SceneEntityJson, SceneJson } from '@waica/engine'
import { MemFS } from '../fs/project-fs'
import { clearComponentOverride, setComponentProp } from '../scene/ops'
import { GlbClipCache } from './glb-clips'
import { SceneInspector } from './inspector/SceneInspector'
import { renderInspector, renderInspectorWithClips, row, section } from './inspector-test-support'
import { defined } from '../../../engine/src/test-support'

afterEach(cleanup)

const CRATE: SceneEntityJson = { name: 'Crate', position: [1, 2, 3], rotation: [0, 90, 0], scale: [2, 1, 2] }

function fields(label: string): HTMLInputElement[] {
  return within(row(label)).getAllByRole<HTMLInputElement>('spinbutton')
}

describe('entity transform rows in a 3D scene (CA-21)', () => {
  it('edits position as X/Y/Z', () => {
    const props = renderInspector({ kind: 'entity', entity: CRATE, sceneName: 'main', space: '3d' })
    const [x, y, z] = fields('position')
    expect([x?.value, y?.value, z?.value]).toEqual(['1', '2', '3'])
    fireEvent.change(defined(z), { target: { value: '9' } })
    expect(props.onTransform).toHaveBeenLastCalledWith('Crate', { position: [1, 2, 9] })
    fireEvent.change(defined(x), { target: { value: '-4' } })
    expect(props.onTransform).toHaveBeenLastCalledWith('Crate', { position: [-4, 2, 3] })
    expect(props.onMove).not.toHaveBeenCalled()
  })

  it('edits rotation (degrees) and scale rows', () => {
    const props = renderInspector({ kind: 'entity', entity: CRATE, sceneName: 'main', space: '3d' })
    const rotation = fields('rotation')
    expect(rotation.map((field) => field.value)).toEqual(['0', '90', '0'])
    fireEvent.change(defined(rotation[1]), { target: { value: '45' } })
    expect(props.onTransform).toHaveBeenLastCalledWith('Crate', { rotation: [0, 45, 0] })
    const scale = fields('scale')
    fireEvent.change(defined(scale[2]), { target: { value: '3' } })
    expect(props.onTransform).toHaveBeenLastCalledWith('Crate', { scale: [2, 1, 3] })
  })

  it('shows the defaults for a transform the entity does not declare, and a 2-number position as z 0', () => {
    renderInspector({ kind: 'entity', entity: { name: 'Bare', position: [5, 6] }, sceneName: 'main', space: '3d' })
    expect(fields('position').map((field) => field.value)).toEqual(['5', '6', '0'])
    expect(fields('rotation').map((field) => field.value)).toEqual(['0', '0', '0'])
    expect(fields('scale').map((field) => field.value)).toEqual(['1', '1', '1'])
  })

  it('keeps the 2D rows for a 2D scene: two position fields, no rotation or scale', () => {
    const props = renderInspector({ kind: 'entity', entity: { name: 'Hero', position: [1, 2] }, sceneName: 'main' })
    const [x, y, z] = fields('position')
    expect(z).toBeUndefined()
    fireEvent.change(defined(y), { target: { value: '7' } })
    expect(props.onMove).toHaveBeenLastCalledWith('Hero', [1, 7])
    expect(defined(x).value).toBe('1')
    expect(screen.queryByText('rotation', { selector: 'span' })).toBeNull()
    expect(screen.queryByText('scale', { selector: 'span' })).toBeNull()
  })
})

const solid = (name: string, shape?: string): SceneEntityJson => ({ name, components: [{ type: 'Collider', props: { ...(shape && { shape }), size: [1, 2, 3] } }] })
const shownSizes = (): string[] => ['Size', 'Radius', 'Height'].filter((label) => screen.queryByText(label, { selector: 'span' }) !== null || screen.queryByText(`${label} (mixed)`, { selector: 'span' }) !== null)

describe('the size rows of a Collider (issue #466)', () => {
  it.each<[string | undefined, string[]]>([
    [undefined, ['Size']],
    ['box', ['Size']],
    ['sphere', ['Radius']],
    ['capsule', ['Radius', 'Height']],
    ['cylinder', ['Radius', 'Height']],
    ['mesh', []],
    ['hull', []],
    ['cone', ['Size', 'Radius', 'Height']],
  ])('with the shape %s are %j', (shape, sizes) => {
    renderInspector({ kind: 'entity', entity: solid('Solid', shape), sceneName: 'main', space: '3d' })

    expect(shownSizes()).toEqual(sizes)
    expect(row('Offset')).toBeDefined()
  })
})

describe('Collider authoring in the Inspector (issue #520)', () => {
  it('clamps a new box dimension, not the other axes or offset, without editing on open', () => {
    const entity: SceneEntityJson = { name: 'Box', components: [{ type: 'Collider', props: { size: [0.005, 2, 0.006], offset: [-1, 0, 0] } }] }
    const props = renderInspector({ kind: 'entity', entity, sceneName: 'main', space: '3d' })
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Size x' }).value).toBe('0.005')
    expect(props.onProp).not.toHaveBeenCalled()
    const sizeY = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Size y' })
    expect(sizeY.step).toBe('0.1')
    expect(sizeY.hasAttribute('min')).toBe(false)
    fireEvent.change(sizeY, { target: { value: '-1' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Box', 'Collider', 'size', [0.005, 0.01, 0.006])
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Offset x' }), { target: { value: '-3' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Box', 'Collider', 'offset', [-3, 0, 0])
  })

  it.each([['Radius', 'radius'], ['Height', 'height']])('clamps new %s edits at the same floor', (label, key) => {
    const props = renderInspector({ kind: 'entity', entity: solid('Capsule', 'capsule'), sceneName: 'main', space: '3d' })
    fireEvent.change(screen.getByRole('spinbutton', { name: label }), { target: { value: '-2' } })
    expect(props.onProp).toHaveBeenCalledWith('Capsule', 'Collider', key, 0.01)
  })

  it('offers no view editing for a 2D entity or for the prefab itself', () => {
    const entity = solid('Solid')
    const overrides = { viewEdit: { toggle: vi.fn() } }
    renderInspector({ kind: 'entity', entity, sceneName: 'main', space: '2d' }, overrides)
    expect(screen.queryByRole('button', { name: 'Edit in view' })).toBeNull()
    cleanup()

    const prefab = { waicaPrefab: 1, type: 'object', components: entity.components ?? [] } as const
    renderInspector({ kind: 'prefab', ref: 'objects/solid', prefab }, overrides, 'third-person')
    expect(screen.queryByRole('button', { name: 'Edit in view' })).toBeNull()
  })

  it('of several entities are the ones that every shape reads', () => {
    const props = renderInspector({ kind: 'multi', sceneName: 'main', entities: [solid('Ball', 'sphere'), solid('Drum', 'cylinder')] })
    expect(shownSizes()).toEqual(['Radius'])
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Radius' }), { target: { value: '-1' } })
    expect(props.onMultiProp).toHaveBeenCalledWith(['Ball', 'Drum'], 'Collider', 'radius', 0.01)
    cleanup()

    renderInspector({ kind: 'multi', sceneName: 'main', entities: [solid('Rock', 'hull'), solid('Drum', 'cylinder')] })
    expect(shownSizes()).toEqual([])
  })
})

describe('SceneInspector (CA-21)', () => {
  const SCENE_3D: SceneJson = {
    waicaScene: 3,
    render: { space: '3d' },
    camera: { kind: 'perspective', position: [0, 4, 12], target: [0, 0, 0] },
    entities: [],
  }

  it('shows render.space read-only and hides sort, batching and projection in a 3D scene', () => {
    render(<SceneInspector scene={SCENE_3D} onRenderProp={vi.fn()} />, { reactStrictMode: true })
    const space = row('space')
    expect(space.textContent).toContain('3d')
    expect(within(space).queryByRole('combobox')).toBeNull()
    expect(within(space).queryByRole('textbox')).toBeNull()
    expect(screen.queryByTestId('ysort-toggle')).toBeNull()
    expect(screen.queryByTestId('batch-toggle')).toBeNull()
    expect(screen.queryByTestId('isometric-toggle')).toBeNull()
    expect(row('camera').textContent).toContain('perspective')
  })

  it('shows the 2D switches and no space row in a 2D scene, as before', () => {
    render(<SceneInspector scene={{ waicaScene: 3, entities: [] }} onRenderProp={vi.fn()} />, { reactStrictMode: true })
    expect(screen.getByTestId('ysort-toggle')).toBeDefined()
    expect(screen.getByTestId('batch-toggle')).toBeDefined()
    expect(screen.getByTestId('isometric-toggle')).toBeDefined()
    expect(screen.queryByText('space', { selector: 'span' })).toBeNull()
  })
})

describe('CameraInspector, perspective camera (CA-21)', () => {
  const camera: SceneCameraJson = { kind: 'perspective', position: [1, 2, 3], target: [4, 5, 6], fov: 50 }

  it('edits position, target and fov', () => {
    const props = renderInspector({ kind: 'camera', camera, entityNames: [] })
    const position = fields('position')
    fireEvent.change(defined(position[2]), { target: { value: '20' } })
    expect(props.onCameraProp).toHaveBeenLastCalledWith('position', [1, 2, 20])
    const target = fields('target')
    expect(target.map((field) => field.value)).toEqual(['4', '5', '6'])
    fireEvent.change(defined(target[0]), { target: { value: '0' } })
    expect(props.onCameraProp).toHaveBeenLastCalledWith('target', [0, 5, 6])
    fireEvent.change(screen.getByRole('slider', { name: /^Field of view/ }), { target: { value: '70' } })
    expect(props.onCameraProp).toHaveBeenLastCalledWith('fov', 70)
  })

  it('shows the defaults of an empty perspective block', () => {
    renderInspector({ kind: 'camera', camera: { kind: 'perspective' }, entityNames: [] })
    expect(fields('position').map((field) => field.value)).toEqual(['0', '5', '10'])
    expect(fields('target').map((field) => field.value)).toEqual(['0', '0', '0'])
  })

  it('has no zoom or limits sections, and the orbit Follow section (issue #181 CA-33)', () => {
    renderInspector({ kind: 'camera', camera, entityNames: ['Hero'] })
    expect(screen.queryByText('Framing', { selector: 'header, header > span' })).toBeNull()
    expect(within(section('Follow')).getByRole('combobox', { name: 'follow' })).toBeDefined()
    expect(screen.queryByText('Limits', { selector: 'header, header > span' })).toBeNull()
  })

  it('keeps the orthographic sections for a 2D camera', () => {
    renderInspector({ kind: 'camera', camera: { position: [1, 2], zoom: 10 }, entityNames: ['Hero'] })
    expect(within(section('Framing')).getByRole('slider', { name: /^Zoom/ })).toBeDefined()
  })
})

describe('CameraInspector, a 3D scene without a camera block (CA-21)', () => {
  it('shows the perspective defaults, not the orthographic sections', () => {
    renderInspector({ kind: 'camera', camera: undefined, entityNames: ['Hero'], space: '3d' })
    expect(fields('position').map((field) => field.value)).toEqual(['0', '5', '10'])
    expect(fields('target').map((field) => field.value)).toEqual(['0', '0', '0'])
    expect(screen.queryByText('Framing', { selector: 'header, header > span' })).toBeNull()
    expect(within(section('Follow')).getByRole('combobox', { name: 'follow' })).toBeDefined()
    expect(screen.queryByText('Limits', { selector: 'header, header > span' })).toBeNull()
  })

  it('edits the perspective fields of the missing block', () => {
    const props = renderInspector({ kind: 'camera', camera: undefined, entityNames: [], space: '3d' })
    fireEvent.change(defined(fields('position')[1]), { target: { value: '8' } })
    expect(props.onCameraProp).toHaveBeenLastCalledWith('position', [0, 8, 10])
  })

  it('keeps the orthographic inspector for a 2D scene without a block', () => {
    renderInspector({ kind: 'camera', camera: undefined, entityNames: [], space: '2d' })
    expect(within(section('Framing')).getByRole('slider', { name: /^Zoom/ })).toBeDefined()
  })
})

describe('CameraInspector, field of view (CA-21)', () => {
  const slider = (): HTMLInputElement => screen.getByRole<HTMLInputElement>('slider', { name: /^Field of view/ })

  it.each([150, 5, 179, 1])('shows a valid fov of %s as it is, not pinned to an end of the slider', (fov) => {
    renderInspector({ kind: 'camera', camera: { kind: 'perspective', fov }, entityNames: [] })
    expect(slider().value).toBe(String(fov))
  })
})

describe('the component picker offers only what runs in the scene’s space (maintainer decision on issue #181)', () => {
  /** The "+ behaviour…" picker's component names. */
  const offered = (): string[] => {
    const picker = screen.getAllByRole<HTMLSelectElement>('combobox').find((select) => select.options[0]?.textContent?.startsWith('+ '))
    return [...defined(picker).options].slice(1).map((option) => option.value)
  }

  it('hides 2D components in a 3D scene and 3D ones in a 2D scene; both-space ones stay', () => {
    renderInspector({ kind: 'entity', entity: { name: 'Bare' }, sceneName: 'main', space: '3d' })
    const in3d = offered()
    cleanup()
    renderInspector({ kind: 'entity', entity: { name: 'Bare' }, sceneName: 'main' })
    const in2d = offered()

    expect(in3d).toEqual(expect.arrayContaining(['CharacterMotor', 'Collider', 'RigidBody', 'Health']))
    expect(in3d).not.toContain('PlatformerMotor')
    expect(in3d).not.toContain('Tilemap')
    expect(in2d).toEqual(expect.arrayContaining(['PlatformerMotor', 'Health']))
    expect(in2d).not.toContain('CharacterMotor')
    expect(in2d).not.toContain('Collider')
    expect(in2d).not.toContain('RigidBody')
  })
})

it('authors a 3D hinge and reads an unset target as blank', () => {
  const entity = { name: 'Door', components: [{ type: 'RigidBody' }, { type: 'Collider' }] }
  const props = renderInspector({ kind: 'entity', entity, sceneName: 'main', space: '3d' })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Hinge' }))
  expect(props.onProp).toHaveBeenLastCalledWith('Door', 'RigidBody', 'hingeEnabled', true)
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Joint type' }).value).toBe('hinge')
  expect(fields('Hinge pivot (local)').map(({ value }) => value)).toEqual(['0', '0', '0'])
  expect(fields('Hinge axis (local)').map(({ value }) => value)).toEqual(['0', '1', '0'])
  const target = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hinge target (blank for world)' })
  expect(target.value).toBe('')
  fireEvent.change(target, { target: { value: 'Frame' } })
  expect(props.onProp).toHaveBeenLastCalledWith('Door', 'RigidBody', 'hingeTarget', 'Frame')
  expect(screen.getByRole('checkbox', { name: 'Hinge limits' })).toBeDefined()
  expect(screen.getByRole('checkbox', { name: 'Hinge return' })).toBeDefined()
})

it('reopens a ball joint with its literal, blank or inherited prefab target', () => {
  const prefab: PrefabJson = { waicaPrefab: 1, type: 'object', components: [{ type: 'RigidBody', props: { hingeEnabled: true, hingeTarget: 'Frame' } }, { type: 'Collider' }] }
  let scene: SceneJson = { waicaScene: 3, entities: [{ name: 'Gate', prefab: 'objects/gate' }] }
  const selection = () => ({ kind: 'entity' as const, entity: defined(scene.entities[0]), sceneName: 'main', space: '3d' as const })
  const prefabs = { 'objects/gate': prefab }
  const view = renderInspectorWithClips(selection(), new GlbClipCache(new MemFS('hinge', {})), { prefabs })
  view.props.onProp.mockImplementation((...args) => {
    const written = setComponentProp(scene, ...args, prefabs)
    scene = JSON.parse(JSON.stringify(written)) as SceneJson
    view.rerender(selection())
  })
  view.props.onResetProp.mockImplementation((...args) => {
    scene = clearComponentOverride(scene, ...args)
    view.rerender(selection())
  })
  const label = 'Hinge target (blank for world)'
  const target = () => screen.getByRole<HTMLInputElement>('textbox', { name: /^Hinge target/ })
  const joint = () => screen.getByRole<HTMLSelectElement>('combobox', { name: /^Joint type/ })
  expect(target().value).toBe('Frame')
  fireEvent.change(joint(), { target: { value: 'ball' } })
  fireEvent.change(target(), { target: { value: 'waica:level frame' } })
  expect(scene.entities[0]?.overrides).toEqual({ RigidBody: { hingeType: 'ball', hingeTarget: 'waica:level frame' } })
  expect(joint().value).toBe('ball')
  expect(target().value).toBe('waica:level frame')
  fireEvent.change(target(), { target: { value: '' } })
  expect(scene.entities[0]?.overrides).toEqual({ RigidBody: { hingeType: 'ball', hingeTarget: null } })
  expect(joint().value).toBe('ball')
  expect(target().value).toBe('')
  fireEvent.click(within(row(label)).getByTitle("Reset to the prefab's value"))
  expect(scene.entities[0]?.overrides).toEqual({ RigidBody: { hingeType: 'ball' } })
  expect(joint().value).toBe('ball')
  expect(target().value).toBe('Frame')
})

describe('what an entity hangs from (issue #299, ADR 0050)', () => {
  const parentSelect = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'parent' })

  it('offers the scene’s other entities as parents; a pick and "none" go through onParent', () => {
    const props = renderInspector({ kind: 'entity', entity: { name: 'Lamp', position: [1, 2] }, sceneName: 'main', parents: ['Shuttle', 'Hero'] })
    expect(within(parentSelect()).getAllByRole('option').map((option) => option.textContent)).toEqual(['none — a root', 'Shuttle', 'Hero'])
    fireEvent.change(parentSelect(), { target: { value: 'Shuttle' } })
    expect(props.onParent).toHaveBeenLastCalledWith('Lamp', 'Shuttle')
    expect(screen.queryByRole('textbox', { name: 'bone' })).toBeNull()
  })

  it('shows a 3D child’s bone, and writes or clears it on blur', () => {
    const sword: SceneEntityJson = { name: 'Sword', parent: 'Hero', bone: 'handslot.r' }
    const props = renderInspector({ kind: 'entity', entity: sword, sceneName: 'main', space: '3d', parents: ['Hero'] })
    expect(parentSelect().value).toBe('Hero')
    const bone = screen.getByRole<HTMLInputElement>('textbox', { name: 'bone' })
    expect(bone.value).toBe('handslot.r')
    fireEvent.blur(bone, { target: { value: 'handslot.l' } })
    expect(props.onBone).toHaveBeenLastCalledWith('Sword', 'handslot.l')
    fireEvent.blur(bone, { target: { value: ' ' } })
    expect(props.onBone).toHaveBeenLastCalledWith('Sword', null)
  })

  it('shows no parent row when no other entity can be one', () => {
    renderInspector({ kind: 'entity', entity: { name: 'Alone' }, sceneName: 'main', parents: [] })
    expect(screen.queryByRole('combobox', { name: 'parent' })).toBeNull()
  })
})
