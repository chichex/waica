// @vitest-environment happy-dom
import { act, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { Model, THREE, type Game, type SceneJson } from '@waica/engine'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { DEFAULT_COPIES_BRUSH, type CopiesBrush } from './model-copies-brush'
import { installViewportHost, liveGame, mountViewport, mouseAt, pressAlong, removeViewportHost, type MountedViewport, type ViewportProps } from './test-viewport'

// The copies brush while it is armed (issue #489): what the pointer no longer does, what it still does, and the circle
// under it. The strokes are viewport-copies-paint.test.tsx's.

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 6, 12], target: [0, 0, 0], fov: 50 },
  entities: [
    { name: 'Grass', position: [-6, 0, -3], components: [{ type: 'Model', props: { shape: 'box', size: 0.5 } }] },
    { name: 'Crate', position: [3, 1, 0], components: [{ type: 'Model', props: { shape: 'box', size: 2 } }] },
  ],
}
/** A camera that looks straight ahead, so the upper half of the view is the sky. */
const LEVEL: SceneJson = { ...SCENE, camera: { kind: 'perspective', position: [0, 1, 12], target: [0, 1, 0], fov: 50 } }

const brushOf = (options: Partial<CopiesBrush> = {}): CopiesBrush => ({ ...DEFAULT_COPIES_BRUSH, entity: 'Grass', mode: 'paint', ...options })

beforeEach(installViewportHost)
afterEach(removeViewportHost)

const liveLoop = (): ((time: number) => void) | null | undefined =>
  fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop

async function tick(): Promise<void> {
  await act(async () => {
    await vi.waitFor(() => defined(liveLoop(), 'the Game loop'), { timeout: 5_000 })
  })
  act(() => defined(liveLoop(), 'the Game loop')(16))
}

async function mount(overrides: Partial<ViewportProps> = {}) {
  const [onSelect, onCopiesStroke] = [vi.fn(), vi.fn()]
  const mounted = mountViewport({ scene: SCENE, registry: { components: { Model } }, showCamera: true, selected: 'Grass', copiesBrush: brushOf(), onSelect, onCopiesStroke, ...overrides })
  await tick()
  return { mounted, game: liveGame(mounted), onSelect, onCopiesStroke }
}

/** The brush, or whatever else changes, as the editor would have it after a frame. */
async function change(mounted: MountedViewport, props: Partial<ViewportProps>): Promise<void> {
  mounted.rerender(props)
  await tick()
}

const copiesOf = (game: Game): unknown => defined(game.find('Grass')?.get(Model)).copies

/** What the gizmo is attached to; undefined while it is let go. */
function gizmoTarget(game: Game): THREE.Object3D | undefined {
  const helper = game.scene.children.find((child) => child.name === 'waica:editor-gizmo')
  const controls: unknown = helper && 'controls' in helper ? helper.controls : undefined
  if (!(controls instanceof TransformControls)) throw new Error('expected the TransformControls helper in the scene')
  return controls.object
}

/** The circle under the pointer, or null while none is shown. */
const circleOf = (game: Game): THREE.Object3D | null => {
  const circle = game.scene.getObjectByName('waica:editor-copies-brush')
  return circle?.visible ? circle : null
}

const CRATE_TOP = [3, 2, 0] as const

describe('selecting with the copies brush (issue #489)', () => {
  it('waits, and so does the gizmo, until it is put away', async () => {
    const { mounted, game, onSelect } = await mount()
    expect(gizmoTarget(game)).toBeUndefined()
    pressAlong(mounted.canvas, game, [CRATE_TOP])
    fireEvent.pointerUp(mounted.canvas, { pointerId: 1 })
    expect(onSelect).not.toHaveBeenCalled()

    await change(mounted, { copiesBrush: brushOf({ mode: 'off' }) })
    expect(gizmoTarget(game)).toBeDefined()
    pressAlong(mounted.canvas, game, [CRATE_TOP])
    expect(onSelect).toHaveBeenCalledWith('Crate')
  })

  it.each<[string, Partial<ViewportProps>]>([
    ['another entity is selected', { selected: 'Crate' }],
    ['several are', { multiSelected: ['Grass', 'Crate'] }],
    ['its Model refuses it', { copiesBrush: null }],
  ])('goes on as ever while %s', async (_when, props) => {
    const { mounted, game, onSelect } = await mount(props)
    expect(gizmoTarget(game)).toBeDefined()
    pressAlong(mounted.canvas, game, [CRATE_TOP])
    expect(onSelect).toHaveBeenCalledWith('Crate')
    expect(copiesOf(game)).toBe('')
  })
})

describe('navigating with the copies brush (issue #489)', () => {
  it.each<[string, object]>([
    ['Alt and the left button', { altKey: true }],
    ['the middle button', { button: 1 }],
    ['the right button', { button: 2 }],
    ['a finger', { pointerType: 'touch' }],
  ])('with %s paints nothing', async (_how, init) => {
    const { mounted, game, onCopiesStroke } = await mount()
    const camera = game.camera.position.clone()
    const [from, to] = [mouseAt(game, [-1, 0, 3], init), mouseAt(game, [1, 0, 3], init)]
    fireEvent.pointerDown(mounted.canvas, from)
    fireEvent.pointerMove(mounted.canvas, to)
    fireEvent.pointerUp(mounted.canvas, to)

    expect(copiesOf(game)).toBe('')
    expect(onCopiesStroke).not.toHaveBeenCalled()
    // happy-dom gives a touch no page position, which is what OrbitControls follows.
    if (!('pointerType' in init)) expect(game.camera.position.equals(camera)).toBe(false)
  })
})

describe('the circle of the copies brush (issue #489)', () => {
  it.each(['paint', 'erase'] as const)('is what the pointer is over to %s, as wide as the brush, and paints nothing by itself', async (mode) => {
    const { mounted, game, onCopiesStroke } = await mount({ copiesBrush: brushOf({ mode, radius: 1.5 }) })
    expect(circleOf(game)).toBeNull()

    for (const point of [[-1, 0, 3], CRATE_TOP] as const) {
      fireEvent.pointerMove(mounted.canvas, mouseAt(game, point))
      await tick()
      const circle = defined(circleOf(game), 'the circle')
      expect(circle.position.distanceTo(new THREE.Vector3(...point))).toBeLessThan(0.001)
      expect(circle.scale.toArray()).toEqual([1.5, 1.5, 1.5])
    }
    await change(mounted, { copiesBrush: brushOf({ mode, radius: 4 }) })
    expect(defined(circleOf(game), 'the circle').scale.x).toBe(4)
    expect(copiesOf(game)).toBe('')
    expect(onCopiesStroke).not.toHaveBeenCalled()
  })

  it('is no surface: the pointer finds the same point under it', async () => {
    const { mounted, game } = await mount({ copiesBrush: brushOf({ radius: 3 }) })
    const pointer = mouseAt(game, [-1, 0, 3])
    const points: number[][] = []
    for (let time = 0; time < 2; time += 1) {
      fireEvent.pointerMove(mounted.canvas, pointer)
      await tick()
      points.push(defined(circleOf(game), 'the circle').position.toArray())
    }
    expect(points[1]).toEqual(points[0])
  })
})

describe('the circle with nothing under the pointer (issue #489)', () => {
  it('hides with the pointer at the sky or out of the view, and with no brush', async () => {
    const { mounted, game } = await mount({ scene: LEVEL })
    const ground = mouseAt(game, [0, 0, 4])
    const showAt = async (event: () => void): Promise<boolean> => {
      event()
      await tick()
      return circleOf(game) !== null
    }
    expect(await showAt(() => fireEvent.pointerMove(mounted.canvas, ground))).toBe(true)
    expect(await showAt(() => fireEvent.pointerMove(mounted.canvas, { ...ground, clientY: 2 }))).toBe(false)
    expect(await showAt(() => fireEvent.pointerMove(mounted.canvas, ground))).toBe(true)
    expect(await showAt(() => fireEvent.pointerLeave(mounted.canvas, { pointerId: 1 }))).toBe(false)
    expect(await showAt(() => fireEvent.pointerMove(mounted.canvas, ground))).toBe(true)
    expect(await showAt(() => mounted.rerender({ copiesBrush: brushOf({ mode: 'off' }) }))).toBe(false)
  })
})
