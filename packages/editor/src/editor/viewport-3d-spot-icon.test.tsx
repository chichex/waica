// @vitest-environment happy-dom
import { act, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { Model, PointLight, SpotLight, THREE, type Game, type SceneJson, type SceneRegistry } from '@waica/engine'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { gizmoArrowAt, installViewportHost, liveGame, mountViewport, mouseAt, removeViewportHost, type MountedViewport } from './test-viewport'

const REGISTRY_3D: SceneRegistry = { components: { Model, PointLight, SpotLight } }

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 6, 12], target: [0, 0, 0], fov: 50 },
  entities: [
    { name: 'Crate', position: [-3, 1, 0], components: [{ type: 'Model', props: { shape: 'box', size: 2 } }] },
    { name: 'Lamp', position: [0, 3, -4], components: [{ type: 'PointLight', props: { distance: 6 } }] },
    { name: 'Beam', position: [5, 4, -6], components: [{ type: 'SpotLight', props: { distance: 6, offsetY: 0.5 } }] },
    { name: 'Marker', position: [-6, 0, 4] },
  ],
}

beforeEach(installViewportHost)
afterEach(removeViewportHost)

const liveLoop = (): ((time: number) => void) | null | undefined =>
  fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop

async function tick(): Promise<void> {
  await act(async () => {
    await vi.waitFor(
      () => {
        if (!liveLoop()) throw new Error('the Viewport started no Game loop')
      },
      { timeout: 5_000 },
    )
  })
  const loop = liveLoop()
  if (!loop) throw new Error('the Viewport started no Game loop')
  act(() => loop(16))
}

async function mount() {
  const onSelect = vi.fn()
  const mounted = mountViewport({ scene: SCENE, registry: REGISTRY_3D, showCamera: true, onSelect, onToggleSelect: vi.fn(), onSelectCamera: vi.fn() })
  await tick()
  return { mounted, game: liveGame(mounted), onSelect }
}

/** A left click where the world point is drawn through the editor camera. */
function clickWorld(mounted: MountedViewport, point: { x: number; y: number; z: number }): void {
  const at = defined(liveGame(mounted).worldToScreen(point), 'a visible point')
  const event = { clientX: at.x, clientY: at.y, pointerId: 1, pointerType: 'mouse', button: 0 }
  fireEvent.pointerDown(mounted.canvas, event)
  fireEvent.pointerUp(mounted.canvas, event)
}

/** The drawn icon sprites, by the position of the entity they stand for. */
function visibleIcons(game: Game): THREE.Sprite[] {
  const found: THREE.Object3D[] = []
  game.scene.traverseVisible((object) => {
    if (object.name === 'waica:editor-icon') found.push(object)
  })
  return found.filter((object): object is THREE.Sprite => object instanceof THREE.Sprite)
}

const iconAt = (game: Game, name: string): THREE.Sprite => {
  const position = defined(game.find(name)).node.getWorldPosition(new THREE.Vector3())
  return defined(visibleIcons(game).find((icon) => icon.position.distanceTo(position) < 1e-6), `the icon of ${name}`)
}

it('gives a SpotLight with no Model its own icon, drawn like the PointLight one (CA-13)', async () => {
  const { game } = await mount()
  const [beam, lamp, marker] = ['Beam', 'Lamp', 'Marker'].map((name) => iconAt(game, name))

  expect(defined(beam).material).not.toBe(defined(lamp).material)
  expect(defined(beam).material).not.toBe(defined(marker).material)
  expect(defined(beam).scale.toArray()).toEqual(defined(lamp).scale.toArray())
  expect([beam, lamp].map((icon) => [defined(icon).material.sizeAttenuation, defined(icon).material.depthTest, defined(icon).material.transparent]))
    .toEqual([[false, false, true], [false, false, true]])
  expect(defined(beam).material.color.getHex()).toBe(defined(lamp).material.color.getHex())
})

it('draws one icon per meshless entity: the spot target under its node adds none (CA-13)', async () => {
  const { game } = await mount()
  const spot = defined(defined(game.find('Beam')).get(SpotLight))
  expect(spot.light?.target.parent).toBe(defined(game.find('Beam')).node)

  // Lamp, Beam, Marker and the scene camera; the Crate has a mesh and the spot's target is no icon.
  expect(visibleIcons(game)).toHaveLength(4)
  expect(visibleIcons(game).map((icon) => icon.position.toArray()).sort()).toEqual([[-6, 0, 4], [0, 3, -4], [0, 6, 12], [5, 4, -6]].sort())
})

it('selects the spot entity on a click on its icon, and not on the empty space of its target (CA-13)', async () => {
  const { mounted, onSelect } = await mount()

  clickWorld(mounted, { x: 5, y: 4, z: -6 })
  expect(onSelect).toHaveBeenLastCalledWith('Beam')

  // The target hangs one unit below the light at (5, 4.5, -6): not a pick target.
  clickWorld(mounted, { x: 5, y: 3.5, z: -6 })
  expect(onSelect).toHaveBeenLastCalledWith(null)
})

const LIGHT_AXES = ['X', 'Y', 'Z'] as const
const LIGHT_DRAGS = (['PointLight', 'SpotLight'] as const).flatMap((type) => LIGHT_AXES.map((axis) => ({ type, axis })))

async function editLights(type: 'PointLight' | 'SpotLight') {
  const scenePath = 'src/scenes/lights.scene.json'
  const onComponentEdited = vi.fn()
  const mode = { scenePath, entity: 'Light', type }
  const scene: SceneJson = {
    ...SCENE,
    camera: { kind: 'perspective', position: [7, 6, 12], target: [1, 1, 0] },
    entities: [
      { name: 'Parent', position: [1, 0, 0], scale: [2, 2, 2], rotation: [0, 25, 0] },
      { name: 'Light', parent: 'Parent', position: [1, 1, 0], scale: [1, 1.5, 0.5], rotation: [0, 15, 10], components: [{ type: 'PointLight', props: { distance: 6 } }, { type: 'SpotLight', props: { distance: 6 } }] },
    ],
  }
  const view = mountViewport({ scene, scenePath, selected: 'Light', componentEdit: mode, registry: REGISTRY_3D, onComponentEdited })
  await tick()
  return { game: liveGame(view), view, mode, onComponentEdited }
}

it.each(LIGHT_DRAGS)('moves $type along the scaled child’s local $axis axis without moving its icon or sibling light', async ({ type, axis }) => {
  const { game, view, mode, onComponentEdited } = await editLights(type)
  const entity = defined(game.find('Light'))
  const origin = entity.position.clone()
  const icon = iconAt(game, entity.name)
  const from = gizmoArrowAt(game, axis)
  const local = new THREE.Vector3().setComponent(LIGHT_AXES.indexOf(axis), 0.72)
  const delta = entity.node.localToWorld(local.clone()).sub(origin)
  const to = from.clone().add(delta)
  fireEvent.pointerDown(view.canvas, mouseAt(game, from.toArray()))
  fireEvent.pointerMove(view.canvas, mouseAt(game, to.toArray(), { ctrlKey: true }))
  await tick()

  const expected = entity.node.localToWorld(local.multiplyScalar(0.5 / 0.72))
  const range = defined(game.scene.getObjectByName('waica:editor-light-range'))
  const cone = defined(game.scene.getObjectByName('waica:editor-spot-cone'))
  expect(range.position.distanceTo(type === 'PointLight' ? expected : origin)).toBeLessThan(1e-6)
  expect(cone.position.distanceTo(type === 'SpotLight' ? expected : origin)).toBeLessThan(1e-6)
  expect(entity.position.toArray()).toEqual(origin.toArray())
  expect(icon.position.toArray()).toEqual(origin.toArray())
  expect(onComponentEdited).not.toHaveBeenCalled()

  fireEvent.pointerUp(view.canvas, mouseAt(game, to.toArray()))
  expect(onComponentEdited).toHaveBeenCalledExactlyOnceWith(mode, { [`offset${axis}`]: 0.5 })
})
