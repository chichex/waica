// @vitest-environment happy-dom
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { Collider, PointLight, SpotLight, THREE, type SceneJson } from '@waica/engine'
import { defined } from '../../../engine/src/test-support'
import { gizmoArrowAt, gizmoControls, installViewportHost, liveGame, mountViewport, mouseAt, removeViewportHost, tickViewport, type ViewportProps } from './test-viewport'

beforeEach(installViewportHost)
afterEach(removeViewportHost)

const MODE = { type: 'Collider', scenePath: 'src/scenes/main.scene.json', entity: 'Ball' } as const
const BALL: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [6, 5, 8], target: [0, 0, 0] },
  entities: [{ name: 'Ball', components: [{ type: 'Collider', props: { shape: 'sphere' } }, { type: 'PointLight' }, { type: 'SpotLight' }] }],
}
const RADIUS_MARK = 'waica:editor-collider-size-radius'
const START_PROPS = { radius: 0.5, offset: [0, 0, 0] }

async function componentViewport(overrides: Partial<ViewportProps> = {}) {
  const onComponentEdited = vi.fn()
  const onSelect = vi.fn()
  const mounted = mountViewport({
    scene: BALL, scenePath: MODE.scenePath, selected: MODE.entity, componentEdit: MODE,
    registry: { components: { Collider, PointLight, SpotLight } }, onComponentEdited, onSelect,
    onGridChange: vi.fn(), ...overrides,
  })
  await tickViewport()
  return { mounted, game: liveGame(mounted), onComponentEdited, onSelect }
}

async function componentPress(kind: 'size' | 'offset') {
  const setup = await componentViewport()
  const { mounted, game } = setup
  const start = kind === 'size' ? defined(game.scene.getObjectByName(RADIUS_MARK)).position.clone() : gizmoArrowAt(game, 'Y')
  const end = kind === 'size' ? start.clone().multiplyScalar(2) : start.clone().add(new THREE.Vector3(0, 1, 0))
  const down = mouseAt(game, start.toArray())
  const move = mouseAt(game, end.toArray())
  fireEvent.pointerDown(mounted.canvas, down)
  return { ...setup, collider: defined(game.find('Ball')?.get(Collider)), down, move }
}

it.each(['size', 'offset'] as const)('owns the %s drag until release, including across frames and outside the canvas', async (kind) => {
  const { mounted, game, collider, down, move, onComponentEdited, onSelect } = await componentPress(kind)
  fireEvent.pointerMove(mounted.canvas, move)
  await tickViewport()
  const camera = game.camera.position.clone()
  const surface = defined(mounted.canvas.parentElement)
  fireEvent.keyDown(surface, { key: 'ArrowRight' })
  fireEvent.pointerDown(mounted.canvas, { ...down, pointerId: 2, button: 1 })
  fireEvent.pointerMove(mounted.canvas, { ...move, pointerId: 2, clientX: move.clientX + 29 })
  fireEvent.pointerCancel(mounted.canvas, { ...move, pointerId: 2 })
  fireEvent.pointerUp(mounted.canvas, { ...move, pointerId: 2 })
  const expected = kind === 'size' ? { radius: 1 } : { offset: [0, 1, 0] }
  expect(game.camera.position).toEqual(camera)
  expect(collider).toMatchObject(expected)
  expect(onComponentEdited).not.toHaveBeenCalled()
  expect(onSelect).not.toHaveBeenCalled()

  fireEvent.pointerUp(surface, move)
  fireEvent.pointerUp(surface, { ...move, clientY: -100 })
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(MODE, expected)
})

it.each(['size', 'offset'] as const)('ends the %s drag where the pointer is released, past the last move', async (kind) => {
  const { mounted, down, move, onComponentEdited } = await componentPress(kind)
  const half = { ...move, clientX: (down.clientX + move.clientX) / 2, clientY: (down.clientY + move.clientY) / 2 }
  fireEvent.pointerMove(mounted.canvas, half)
  fireEvent.pointerUp(mounted.canvas, move)
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(MODE, kind === 'size' ? { radius: 1 } : { offset: [0, 1, 0] })
})

it.each(['size', 'offset'] as const)('cancels the %s preview and ignores a late release', async (kind) => {
  const { mounted, collider, move, onComponentEdited } = await componentPress(kind)
  fireEvent.pointerMove(mounted.canvas, move)
  fireEvent.pointerCancel(mounted.canvas, move)
  expect(collider).toMatchObject(START_PROPS)
  fireEvent.pointerUp(mounted.canvas, move)
  expect(onComponentEdited).not.toHaveBeenCalled()
})

it.each(['size', 'offset'] as const)('commits nothing for a click on the %s handle', async (kind) => {
  const { mounted, down, onComponentEdited, onSelect } = await componentPress(kind)
  fireEvent.pointerUp(mounted.canvas, down)
  expect(onComponentEdited).not.toHaveBeenCalled()
  expect(onSelect).not.toHaveBeenCalled()
})

it.each(['size', 'offset'] as const)('drops a held %s gesture on switching scenes, even with the same entity name', async (kind) => {
  const { mounted, game, collider, move, onComponentEdited } = await componentPress(kind)
  fireEvent.pointerMove(mounted.canvas, move)
  const scene = { ...BALL, entities: [{ name: 'Ball', components: [{ type: 'Collider', props: { radius: 4 } }] }] }
  mounted.rerender({ scene, scenePath: 'src/scenes/away.scene.json', componentEdit: null })
  fireEvent.pointerUp(mounted.canvas, move)
  expect(onComponentEdited).not.toHaveBeenCalled()
  expect(collider).toMatchObject(START_PROPS)
  expect(game.find('Ball')?.get(Collider)?.radius).toBe(4)
  expect(gizmoControls(game).dragging).toBe(false)
})

it.each(['size', 'offset'] as const)('restores a held %s preview when component mode ends', async (kind) => {
  const { mounted, game, collider, move, onComponentEdited } = await componentPress(kind)
  fireEvent.pointerMove(mounted.canvas, move)
  mounted.rerender({ componentEdit: null })
  expect(collider).toMatchObject(START_PROPS)
  expect(gizmoControls(game).dragging).toBe(false)
  fireEvent.pointerUp(mounted.canvas, move)
  expect(onComponentEdited).not.toHaveBeenCalled()
})

it('does not overwrite an Inspector edit made during a size drag, even if it matches the live preview', async () => {
  const { mounted, collider, move, onComponentEdited } = await componentPress('size')
  fireEvent.pointerMove(mounted.canvas, move)
  const scene = { ...BALL, entities: [{ name: 'Ball', components: [{ type: 'Collider', props: { shape: 'sphere', radius: 1 } }] }] }
  mounted.handle().applyProp('Ball', 'Collider', 'radius', 1)
  mounted.rerender({ scene })
  fireEvent.pointerUp(mounted.canvas, move)
  expect(collider.radius).toBe(1)
  expect(onComponentEdited).not.toHaveBeenCalled()
})

it.each([{ button: 0, altKey: true }, { button: 1 }])('lets a navigation press over a size mark orbit (%j)', async (buttons) => {
  const { mounted, game, onSelect, onComponentEdited } = await componentViewport()
  const mark = defined(game.scene.getObjectByName(RADIUS_MARK))
  const from = mouseAt(game, mark.position.toArray(), buttons)
  const to = { ...from, clientX: from.clientX + 30, clientY: from.clientY + 15 }
  const before = game.camera.position.clone()
  fireEvent.pointerDown(mounted.canvas, from)
  fireEvent.pointerMove(mounted.canvas, to)
  fireEvent.pointerUp(mounted.canvas, to)
  expect(game.camera.position.distanceTo(before)).toBeGreaterThan(0)
  expect(onComponentEdited).not.toHaveBeenCalled()
  expect(onSelect).not.toHaveBeenCalled()
})

it('keeps the active wire and handles usable without turning passive helpers back on', async () => {
  const { mounted, game, onComponentEdited } = await componentViewport({ componentEdit: null })
  const toggle = screen.getByTitle('Show helpers')
  fireEvent.click(toggle)
  await tickViewport()
  const wire = defined(game.scene.getObjectByName('waica:editor-collider'))
  const frustum = defined(game.scene.getObjectByName('waica:editor-frustum'))
  expect(wire.visible).toBe(false)
  mounted.rerender({ componentEdit: MODE })
  expect(wire.visible).toBe(true)
  expect(frustum.visible).toBe(false)
  expect(gizmoControls(game).object?.name).toBe('waica:editor-gizmo-pivot')
  const mark = defined(game.scene.getObjectByName(RADIUS_MARK))
  expect(mark.visible).toBe(true)
  const to = mouseAt(game, mark.position.clone().multiplyScalar(2).toArray())
  fireEvent.pointerDown(mounted.canvas, mouseAt(game, mark.position.toArray()))
  fireEvent.pointerMove(mounted.canvas, to)
  fireEvent.pointerUp(mounted.canvas, to)
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(MODE, { radius: 1 })
  mounted.rerender({ componentEdit: null })
  expect(wire.visible).toBe(false)
  fireEvent.click(toggle)
})

it('only shows the active component’s handles, then gives control back to the entity’s Rotate mode', async () => {
  const { mounted, game } = await componentViewport({ componentEdit: null })
  const control = gizmoControls(game)
  fireEvent.click(screen.getByRole('button', { name: 'Rotate (E)' }))
  await tickViewport()
  expect(control.mode).toBe('rotate')
  mounted.rerender({ componentEdit: MODE })
  expect(control.mode).toBe('translate')
  expect(game.scene.getObjectByName(RADIUS_MARK)?.visible).toBe(true)
  mounted.rerender({ componentEdit: { ...MODE, type: 'SpotLight' } })
  expect(game.scene.getObjectByName(RADIUS_MARK)?.visible).not.toBe(true)
  expect(control.mode).toBe('translate')
  mounted.rerender({ componentEdit: null })
  expect(control.mode).toBe('rotate')
})

it.each<Partial<ViewportProps>>([
  { multiSelected: ['Ball', 'Other'] }, { mode: 'play' }, { prefabStage: true },
])('does not create component marks outside single-entity 3D scene editing (%j)', async (props) => {
  const { game } = await componentViewport(props)
  expect(game.scene.getObjectByName(RADIUS_MARK)).toBeUndefined()
})

it('hides both component handles after clearing the selection', async () => {
  const { mounted, game } = await componentViewport()
  expect(game.scene.getObjectByName(RADIUS_MARK)?.visible).toBe(true)
  expect(gizmoControls(game).object).toBeDefined()
  mounted.rerender({ selected: null })
  expect(game.scene.getObjectByName(RADIUS_MARK)?.visible).not.toBe(true)
  expect(gizmoControls(game).object).toBeUndefined()
})

it('does not build component handles in 2D even if the selected Collider and mode match', async () => {
  const { game } = await componentViewport({ scene: { ...BALL, render: undefined, camera: undefined } })
  expect(game.space).toBe('2d')
  expect(game.find('Ball')?.get(Collider)).toBeInstanceOf(Collider)
  expect(game.scene.getObjectByName(RADIUS_MARK)).toBeUndefined()
  expect(game.scene.getObjectByName('waica:editor-gizmo')).toBeUndefined()
})
