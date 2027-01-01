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

import { Collider, GltfModelBackend, Model, THREE, type Game, type SceneComponentJson, type SceneJson } from '@waica/engine'
import { boxFile, ShapedModels } from '../../../engine/src/physics-3d/test-model-collider'
import { defined } from '../../../engine/src/test-support'
import { gizmoArrowAt, installViewportHost, liveGame, mountViewport, mouseAt, removeViewportHost, tickViewport as tick } from './test-viewport'

// Issue #466: the wires of the shapes that are not a box, a sphere or a capsule.

beforeEach(installViewportHost)
afterEach(removeViewportHost)

/** The edit view of a scene with one Collider of that shape at (1, 0, 0), after the components given and with the extra shapes given. */
async function viewOf(shape: string, before: SceneComponentJson[] = [], shapes: unknown[] = []): Promise<Game> {
  const collider: SceneComponentJson = { type: 'Collider', props: { shape, radius: 0.5, height: 3, offset: [0, 1, 0], shapes } }
  const scene: SceneJson = {
    waicaScene: 3,
    render: { space: '3d' },
    camera: { kind: 'perspective' },
    entities: [{ name: 'Solid', position: [1, 0, 0], components: [...before, collider] }],
  }
  const mounted = mountViewport({ scene, registry: { components: { Model, Collider } } })
  await tick()
  return liveGame(mounted)
}

/** The box around the Collider's wire, or null while it draws none. */
function wired(game: Game): number[] | null {
  const box = new THREE.Box3().setFromObject(defined(game.scene.getObjectByName('waica:editor-collider'), 'the wire'))
  return box.isEmpty() ? null : [...box.min.toArray(), ...box.max.toArray()].map((value) => Math.round(value * 1e3) / 1e3 + 0)
}

/** The box around each wire of the Collider's extra shapes, in order; undefined while there is none of them. */
function extrasWired(game: Game): number[][] | undefined {
  const holder = game.scene.getObjectByName('waica:editor-collider-shapes')
  holder?.updateWorldMatrix(true, true)
  return holder?.children.map((wire) => {
    // From its vertices: the box of a turned wire is not the box of its box.
    const box = new THREE.Box3().setFromObject(wire, true)
    return [...box.min.toArray(), ...box.max.toArray()].map((value) => Math.round(value * 1e3) / 1e3 + 0)
  })
}

const colliderOf = (game: Game): Collider => defined(game.find('Solid')?.get(Collider))

it('draws each extra shape at its offset and its turn, at the scale of the engine, and its own as before (issue #472)', async () => {
  const game = await viewOf('cylinder', [], [{ size: [2, 0.5, 1], offset: [1, 0, 0], rotation: [0, 0, 90] }, { shape: 'sphere', radius: 0.5, offset: [0, 3, 0] }])
  expect(wired(game)).toEqual([0.5, -0.5, -0.5, 1.5, 2.5, 0.5])
  expect(extrasWired(game)).toEqual([[1.75, -1, -0.5, 2.25, 1, 0.5], [0.5, 2.5, -0.5, 1.5, 3.5, 0.5]])

  defined(game.find('Solid')).scale.set(1, 2, 1)
  await tick()

  // The box is 0.5 tall along its own y, which lies along the entity's x: that is what the scale doubles.
  expect(extrasWired(game)).toEqual([[1.5, -1, -0.5, 2.5, 1, 0.5], [0, 5, -1, 2, 7, 1]])
})

it('draws the extra shapes again as one is edited, added or removed, and leaves out what is no shape (issue #472)', async () => {
  const game = await viewOf('cylinder', [], [{}])
  expect(extrasWired(game)).toEqual([[0.5, -0.5, -0.5, 1.5, 0.5, 0.5]])

  colliderOf(game).shapes = [{ size: [2, 2, 2] }, { shape: 'mesh' } as never, { shape: 'cylinder', radius: 1, height: 1 }]
  await tick()
  expect(extrasWired(game)).toEqual([[0, -1, -1, 2, 1, 1], [0, -0.5, -1, 2, 0.5, 1]])

  colliderOf(game).shapes = []
  await tick()
  expect(extrasWired(game)).toBeUndefined()
})

it('is as wide and tall as the cylinder', async () => {
  expect(wired(await viewOf('cylinder'))).toEqual([0.5, -0.5, -0.5, 1.5, 2.5, 0.5])
})

it('stays round as the entity is scaled, as wide as the larger of x and z, like its body', async () => {
  const game = await viewOf('cylinder')

  defined(game.find('Solid')).scale.set(1, 2, 3)
  await tick()

  expect(wired(game)).toEqual([-0.5, -1, -1.5, 2.5, 5, 1.5])
})

it.each(['mesh', 'hull'])('of a %s appears with the file of its Model and changes with its src', async (shape) => {
  const files = new ShapedModels()
  const held = boxFile([2, 4, 6])
  files.hold(held)
  // The Viewport builds its own Game over the real loader: this stands in for what it reads.
  vi.spyOn(GltfModelBackend.prototype, 'load').mockImplementation((url) => files.load(url))
  const game = await viewOf(shape, [{ type: 'Model', props: { src: held } }])
  expect(wired(game)).toBeNull()

  files.release(held)
  await game.assets.ready()
  await tick()
  expect(wired(game)).toEqual([0, -1, -3, 2, 3, 3])

  defined(game.find('Solid')?.get(Model)).src = boxFile([2, 2, 2])
  await game.assets.ready()
  await tick()
  expect(wired(game)).toEqual([0, 0, -1, 2, 2, 1])
})

async function editing(shape: string, props: SceneComponentJson['props'] = {}, camera: SceneJson['camera'] = { kind: 'perspective', position: [6, 5, 8], target: [0, 0, 0] }) {
  const path = 'src/scenes/collider.scene.json'
  const onComponentEdited = vi.fn()
  const scene: SceneJson = {
    waicaScene: 3,
    render: { space: '3d' },
    camera,
    entities: [{ name: 'Solid', components: [{ type: 'Collider', props: { shape, size: [2, 2, 2], height: 3, shapes: [{ offset: [3, 0, 0] }], ...props } }] }],
  }
  const mode = { scenePath: path, entity: 'Solid', type: 'Collider' } as const
  const view = mountViewport({ scene, scenePath: path, selected: 'Solid', componentEdit: mode, registry: { components: { Collider } }, onComponentEdited })
  await tick()
  return { view, game: liveGame(view), mode, onComponentEdited }
}

it.each([[0, -1], [0, 1], [1, -1], [1, 1], [2, -1], [2, 1]])('resizes box face %i/%i without moving the opposite face or extras', async (axis, side) => {
  const { view, game, mode, onComponentEdited } = await editing('box')
  const mark = defined(game.scene.getObjectByName(`waica:editor-collider-size-box-${axis}-${side}`))
  const from = mark.position.clone()
  const to = from.clone().setComponent(axis, 2 * side)
  const extras = extrasWired(game)
  fireEvent.pointerDown(view.canvas, mouseAt(game, from.toArray()))
  fireEvent.pointerMove(view.canvas, mouseAt(game, to.toArray()))
  await tick()

  const expectedSize = [2, 2, 2]
  expectedSize[axis] = 3
  const expectedOffset = [0, 0, 0]
  expectedOffset[axis] = side / 2
  const bounds = defined(wired(game))
  expect(bounds[axis + (side === 1 ? 0 : 3)]).toBe(-side)
  expect(bounds[axis + (side === 1 ? 3 : 0)]).toBe(2 * side)
  expect(extrasWired(game)).toEqual(extras)
  expect(onComponentEdited).not.toHaveBeenCalled()

  fireEvent.pointerUp(defined(view.canvas.parentElement), mouseAt(game, to.toArray(), { clientX: -20 }))
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(mode, { size: expectedSize, offset: expectedOffset })
})

const sizeMark = (game: Game, key: string): THREE.Object3D | undefined => game.scene.getObjectByName(`waica:editor-collider-size-${key}`)

it('does not offer a box face head-on, and exposes it again when the camera orbits', async () => {
  const { view, game } = await editing('box', {}, { kind: 'perspective', position: [8, 0, 0], target: [0, 0, 0] })
  expect(sizeMark(game, 'box-0-1')?.visible).not.toBe(true)
  expect(sizeMark(game, 'box-0--1')?.visible).not.toBe(true)
  expect(sizeMark(game, 'box-1-1')?.visible).toBe(true)

  const surface = defined(view.canvas.parentElement)
  for (let step = 0; step < 4; step += 1) fireEvent.keyDown(surface, { key: 'ArrowRight' })
  await tick()
  expect(sizeMark(game, 'box-0-1')?.visible).toBe(true)
  expect(sizeMark(game, 'box-0--1')?.visible).toBe(true)
})

it('does not choose either face when their hit areas overlap away from the Move center', async () => {
  const { game } = await editing('box', {}, { kind: 'perspective', position: [8, 8, 0], target: [0, 0, 0] })
  expect(sizeMark(game, 'box-0-1')?.visible).not.toBe(true)
  expect(sizeMark(game, 'box-1--1')?.visible).not.toBe(true)
  expect(sizeMark(game, 'box-2-1')?.visible).toBe(true)
})

it('moves a small box from the Move center without grabbing any crowded face', async () => {
  const size = [0.02, 0.02, 0.02]
  const { view, game, mode, onComponentEdited } = await editing('box', { size })
  expect(game.scene.children.some((child) => child.name.startsWith('waica:editor-collider-size-') && child.visible)).toBe(false)

  const from = mouseAt(game, [0, 0, 0])
  const to = mouseAt(game, [0, 1, 0])
  fireEvent.pointerDown(view.canvas, from)
  fireEvent.pointerMove(view.canvas, to)
  fireEvent.pointerUp(view.canvas, to)
  const collider = colliderOf(game)
  expect(collider.size).toEqual(size)
  expect(collider.offset[1]).toBeGreaterThan(0)
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(mode, { offset: collider.offset })
})

it.each([
  { shape: 'box', handle: 'box-0-1', delta: [-3, 0, 0], expected: { size: [0.01, 2, 2], offset: [-0.995, 0, 0] } },
  { shape: 'sphere', handle: 'radius', delta: [-1, 0, -1], expected: { radius: 0.01 } },
  { shape: 'capsule', handle: 'radius', delta: [2, 0, 2], expected: { radius: 1.5 } },
  { shape: 'capsule', handle: 'height', delta: [0, -1.4, 0], expected: { height: 1 } },
] as const)('clamps the $shape $handle after applying the position step', async ({ shape, handle, delta, expected }) => {
  const { view, game, mode, onComponentEdited } = await editing(shape)
  const start = defined(game.scene.getObjectByName(`waica:editor-collider-size-${handle}`)).position.clone()
  const to = start.clone().add(new THREE.Vector3(...delta))
  fireEvent.pointerDown(view.canvas, mouseAt(game, start.toArray()))
  fireEvent.pointerMove(view.canvas, mouseAt(game, to.toArray(), { ctrlKey: true }))
  fireEvent.pointerUp(view.canvas, mouseAt(game, to.toArray()))
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(mode, expected)
})

it.each([
  { handle: 'radius', delta: [Math.SQRT1_2 / 4, 0, Math.SQRT1_2 / 4], height: 3, tip: 1.5, expected: { radius: 0.75 }, extent: [0.75, 1.5] },
  { handle: 'height', delta: [0, 0.25, 0], height: 3, tip: 1.5, expected: { height: 3.5 }, extent: [0.5, 1.75] },
  { handle: 'height', delta: [0, 0.25, 0], height: 0.5, tip: 0.5, expected: { height: 1.5 }, extent: [0.5, 0.75] },
] as const)('drags the capsule $handle along the wire from height $height', async ({ handle, delta, height, tip, expected, extent }) => {
  const { view, game, mode, onComponentEdited } = await editing('capsule', { height })
  const from = defined(sizeMark(game, handle)).position.clone()
  expect(wired(game)?.[4]).toBe(tip)
  if (handle === 'height') expect(from.y).toBe(tip)
  const to = mouseAt(game, from.clone().add(new THREE.Vector3(...delta)).toArray())
  fireEvent.pointerDown(view.canvas, mouseAt(game, from.toArray()))
  fireEvent.pointerMove(view.canvas, to)
  await tick()
  expect(wired(game)?.slice(3, 5)).toEqual(extent)
  fireEvent.pointerUp(view.canvas, to)
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(mode, expected)
})

it.each(['X', 'Y', 'Z'] as const)('moves a cylinder on local %s even though it has no size marks', async (axis) => {
  const { view, game, mode, onComponentEdited } = await editing('cylinder')
  const index = 'XYZ'.indexOf(axis)
  const before = defined(wired(game))
  const from = gizmoArrowAt(game, axis)
  const to = from.clone().setComponent(index, from.getComponent(index) + 0.7)
  const expected = [0, 0, 0]
  expected[index] = 0.5
  expect(game.scene.children.some((child) => child.name.startsWith('waica:editor-collider-size-') && child.visible)).toBe(false)
  fireEvent.pointerDown(view.canvas, mouseAt(game, from.toArray()))
  fireEvent.pointerMove(view.canvas, mouseAt(game, to.toArray(), { ctrlKey: true }))
  await tick()

  expect(wired(game)).toEqual(before.map((edge, i) => edge + (expected[i % 3] ?? 0)))
  expect(colliderOf(game).entity.position.toArray()).toEqual([0, 0, 0])
  fireEvent.pointerUp(view.canvas, mouseAt(game, to.toArray()))
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(mode, { offset: expected })
})

it('snaps a sphere radius to the current position step while Ctrl is held', async () => {
  const { view, game, mode, onComponentEdited } = await editing('sphere')
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Position snap step' }), { target: { value: '0.25' } })
  const start = defined(game.scene.getObjectByName('waica:editor-collider-size-radius')).position.clone()
  const to = start.clone().multiplyScalar(1.6)
  fireEvent.pointerDown(view.canvas, mouseAt(game, start.toArray()))
  fireEvent.pointerMove(view.canvas, mouseAt(game, to.toArray(), { ctrlKey: true }))
  await tick()
  expect(wired(game)).toEqual([-0.75, -0.75, -0.75, 0.75, 0.75, 0.75])
  fireEvent.pointerUp(view.canvas, mouseAt(game, to.toArray()))
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(mode, { radius: 0.75 })
})
