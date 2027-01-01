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

import { Model, PointLight, raycastPick, THREE, type Game, type SceneEntityJson, type SceneJson } from '@waica/engine'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { DEFAULT_COPIES_BRUSH, type CopiesBrush } from './model-copies-brush'
import { matrixOf, placesOf, seededChance } from './test-copies-brush'
import { installViewportHost, liveGame, mountViewport, mouseAt, pressAlong, removeViewportHost, type MountedViewport } from './test-viewport'

type Point = readonly [number, number, number]

const VIEW = { width: 800, height: 600 }

const box = (name: string, entity: Partial<SceneEntityJson> = {}, props: Record<string, unknown> = {}): SceneEntityJson => ({
  name,
  components: [{ type: 'Model', props: { shape: 'box', size: 1, ...props } }],
  ...entity,
})

const GRASS = box('Grass', { position: [0, 0, 0] }, { size: 3 })
/** Its top is at y = 2, from -2 to 2 along x and z. */
const TABLE = box('Table', { position: [0, 1, 0], scale: [4, 2, 4] })

const sceneOf = (...entities: SceneEntityJson[]): SceneJson => ({
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 6, 12], target: [0, 0, 0], fov: 50 },
  entities,
})

const brushOf = (options: Partial<CopiesBrush> = {}): CopiesBrush => ({ ...DEFAULT_COPIES_BRUSH, entity: 'Grass', mode: 'paint', radius: 1, density: 6, ...options })

beforeEach(() => {
  installViewportHost()
  vi.spyOn(Math, 'random').mockImplementation(seededChance())
})
afterEach(removeViewportHost)

const liveLoop = (): ((time: number) => void) | null | undefined =>
  fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop

async function tick(): Promise<void> {
  await act(async () => {
    await vi.waitFor(() => defined(liveLoop(), 'the Game loop'), { timeout: 5_000 })
  })
  act(() => defined(liveLoop(), 'the Game loop')(16))
}

/** The scene with the brush armed on its Grass, and one frame drawn. */
async function mount(scene: SceneJson, brush = brushOf(), overrides: Parameters<typeof mountViewport>[0] = {}) {
  const [onSelect, onCopiesStroke] = [vi.fn(), vi.fn<(name: string, copies: string) => void>()]
  const mounted = mountViewport({ scene, registry: { components: { Model, PointLight } }, showCamera: true, selected: 'Grass', copiesBrush: brush, onSelect, onCopiesStroke, ...overrides })
  await tick()
  const model = (): Model => defined(liveGame(mounted).find('Grass')?.get(Model), 'the Model of the Grass')
  return { mounted, onSelect, onCopiesStroke, model, game: () => liveGame(mounted) }
}

const press = (mounted: MountedViewport, ...points: Point[]): void => pressAlong(mounted.canvas, liveGame(mounted), points)
const release = (mounted: MountedViewport): void => void fireEvent.pointerUp(mounted.canvas, { pointerId: 1 })

/** Where in the world the copies of the Grass stand now, on the stage. */
function standing(game: Game): THREE.Vector3[] {
  const grass = defined(game.find('Grass'), 'the Grass')
  grass.node.updateWorldMatrix(true, false)
  return placesOf(grass.get(Model)?.copies).map(({ position }) => new THREE.Vector3(...position).applyMatrix4(grass.node.matrixWorld))
}

/** What the camera sees where `point` is drawn, but for the Grass. */
function seenAt(game: Game, point: THREE.Vector3): THREE.Vector3 {
  const drawn = defined(game.worldToScreen(point), 'a visible point')
  if (!(game.camera instanceof THREE.PerspectiveCamera)) throw new Error('expected a perspective camera')
  const pick = raycastPick(game.camera, { nx: drawn.x / VIEW.width, ny: drawn.y / VIEW.height }, game.entities.filter(({ name }) => name !== 'Grass'))
  return new THREE.Vector3().copy(defined(pick, 'a surface').point)
}

const distanceTo = (from: Point, to: Point) => (at: THREE.Vector3): number =>
  new THREE.Line3(new THREE.Vector3(...from), new THREE.Vector3(...to)).closestPointToPoint(at, true, new THREE.Vector3()).distanceTo(at)

describe('painting copies in the 3D viewport (issue #489)', () => {
  it('leaves them on the ground where the pointer goes, seen before it is let go and committed once', async () => {
    const onRangeSelect = vi.fn()
    const { mounted, onCopiesStroke, model, game } = await mount(sceneOf(GRASS), brushOf(), { onRangeSelect })
    press(mounted, [-3, 0, 3], [0, 0, 3], [3, 0, 3])
    expect(document.querySelector('.ed-marquee')).toBeNull()

    const seen = standing(game())
    expect(seen.length).toBeGreaterThan(8)
    expect(model().copyCount?.total).toBe(seen.length)
    for (const at of seen) {
      expect(at.y).toBeCloseTo(0, 5)
      expect(distanceTo([-3, 0, 3], [3, 0, 3])(at)).toBeLessThanOrEqual(1.0001)
    }
    expect(onCopiesStroke).not.toHaveBeenCalled()

    release(mounted)
    expect(onCopiesStroke).toHaveBeenCalledTimes(1)
    expect(onRangeSelect).not.toHaveBeenCalled()
    const [name, copies] = defined(onCopiesStroke.mock.lastCall)
    expect(name).toBe('Grass')
    placesOf(copies).forEach(({ position }, index) => expect(new THREE.Vector3(...position).distanceTo(defined(seen[index]))).toBeLessThan(0.001))
  })

  it('does not take the Model being painted for a surface, while it is one or many', async () => {
    const { mounted, game } = await mount(sceneOf(GRASS))
    // The Grass is a box from -1.5 to 1.5, which stands before this ground.
    press(mounted, [0, 0, -0.5], [0.5, 0, -0.5])
    const seen = standing(game())
    expect(seen.length).toBeGreaterThan(3)
    for (const at of seen) expect(at.y).toBeCloseTo(0, 5)
  })
})

describe('what a painted copy rests on (issue #489)', () => {
  const TOWER = box('Tower', { position: [0, 3, 0], scale: [1, 6, 1] })
  const ROOF = box('Roof', { position: [0, 2, -2], scale: [6, 0.2, 4] })

  it.each<{ where: string; entity: SceneEntityJson; path: Point[] }>([
    { where: 'on top of another Model', entity: TABLE, path: [[-1, 2, 0], [1, 2, 0]] },
    { where: 'beside a tall box', entity: TOWER, path: [[-1.5, 0, 1], [1.5, 0, 1]] },
    { where: 'by the eave of a roof', entity: ROOF, path: [[-1, 0, 0.5], [1, 0, 0.5]] },
  ])('is what the camera sees there: $where', async ({ entity, path }) => {
    const { mounted, game } = await mount(sceneOf(GRASS, entity))
    press(mounted, ...path)
    const seen = standing(game())
    const height = defined(path[0])[1]
    expect(seen.filter(({ y }) => Math.abs(y - height) < 0.001).length).toBeGreaterThan(3)
    for (const at of seen) expect(seenAt(game(), at).distanceTo(at), JSON.stringify(at)).toBeLessThan(0.01)
  })

  it.each([0.5, 1.5])('is never out of a circle of %s m, also at the edge of a table', async (radius) => {
    const { mounted, game } = await mount(sceneOf(GRASS, TABLE), brushOf({ radius, density: 20 }))
    const edge: Point = [0, 2, 1.9]
    press(mounted, edge, edge, edge)
    const away = standing(game()).map(distanceTo(edge, edge))
    expect(away.length).toBeGreaterThan(3)
    expect(Math.max(...away)).toBeLessThanOrEqual(radius + 0.0001)
    // So the wider one reaches farther than the other can.
    expect(Math.max(...away)).toBeGreaterThan(radius / 2)
  })
})

describe('where the brush paints (issue #489)', () => {
  it('goes past the icon of a light, and so do the eraser and the circle', async () => {
    const lamp: SceneEntityJson = { name: 'Lamp', position: [0, 2, 6], components: [{ type: 'PointLight' }] }
    const { mounted, game, onSelect } = await mount(sceneOf(GRASS, lamp))
    press(mounted, [0, 2, 6])
    await tick()
    const painted = standing(game())
    expect(painted.length).toBeGreaterThan(0)
    for (const at of painted) expect(at.y).toBeCloseTo(0, 5)
    expect(defined(game().scene.getObjectByName('waica:editor-copies-brush')).position.y).toBeCloseTo(0, 5)
    release(mounted)

    mounted.rerender({ copiesBrush: brushOf({ mode: 'erase', radius: 2 }) })
    press(mounted, [0, 2, 6])
    expect(standing(game())).toEqual([])
    release(mounted)

    // Without the brush, that is where the icon takes a click.
    mounted.rerender({ copiesBrush: brushOf({ mode: 'off' }) })
    press(mounted, [0, 2, 6])
    expect(onSelect).toHaveBeenCalledWith('Lamp')
  })

  it('is under the pointer with an entity and a parent moved, turned and scaled, and each copy is as the model was', async () => {
    const rig = box('Rig', { position: [2, 1, -1], rotation: [0, 30, 0], scale: [2, 2, 2] })
    const lying = box('Grass', { parent: 'Rig', position: [1, 0, 0], rotation: [-90, 0, 0], scale: [0.5, 0.5, 0.5] })
    const { mounted, game } = await mount(sceneOf(rig, lying), brushOf({ turn: 0, scale: 0 }))
    const { node } = defined(game().find('Grass'))
    node.updateWorldMatrix(true, false)
    const before = node.matrixWorld.clone()
    press(mounted, [-3, 0, 4], [-1, 0, 4])

    const seen = standing(game())
    expect(seen.length).toBeGreaterThan(3)
    for (const at of seen) {
      expect(at.y).toBeCloseTo(0, 5)
      expect(distanceTo([-3, 0, 4], [-1, 0, 4])(at)).toBeLessThanOrEqual(1.0001)
    }
    for (const [index, place] of placesOf(game().find('Grass')?.get(Model)?.copies).entries()) {
      const world = node.matrixWorld.clone().multiply(matrixOf(place))
      const expected = before.clone().setPosition(defined(seen[index]))
      expect(Math.max(...world.elements.map((value, at) => Math.abs(value - defined(expected.elements[at]))))).toBeLessThan(1e-6)
    }
  })
})

describe('erasing copies in the 3D viewport (issue #489)', () => {
  const THREE_COPIES = '0 0 3 0 0 0 1 1 1;2 0 3 0 0 0 1 1 1;-4 0 3 0 0 0 1 1 1'
  const copied = sceneOf(box('Grass', {}, { copies: THREE_COPIES }))

  it('takes the ones the pointer goes over before it is let go, and commits once', async () => {
    const { mounted, onCopiesStroke, game } = await mount(copied, brushOf({ mode: 'erase' }))
    press(mounted, [0, 0, 3], [2, 0, 3])
    expect(standing(game()).map(({ x }) => x)).toEqual([-4])
    expect(onCopiesStroke).not.toHaveBeenCalled()

    release(mounted)
    expect(onCopiesStroke.mock.calls).toEqual([['Grass', '-4 0 3 0 0 0 1 1 1']])
  })

  it('leaves the ones that a table hides when the pointer goes past its edge', async () => {
    // On the table, on the ground behind it, and where the ground shows again over its far edge.
    const copies = '0 2 -1 0 0 0 1 1 1;0 0 -7.5 0 0 0 1 1 1;0 0 -9.5 0 0 0 1 1 1'
    const { mounted, game } = await mount(sceneOf(TABLE, box('Grass', {}, { copies })), brushOf({ mode: 'erase' }))
    press(mounted, [0, 2, -1.9], [0, 0, -9.5])
    expect(standing(game()).map(({ z }) => z)).toEqual([-7.5])
  })

  it('brings the one model back with the last of them', async () => {
    const { mounted, onCopiesStroke, model } = await mount(copied, brushOf({ mode: 'erase' }))
    press(mounted, [-4, 0, 3], [2, 0, 3])
    expect(model().copies).toBe('')
    expect(model().copyCount).toBeNull()

    release(mounted)
    expect(onCopiesStroke.mock.calls).toEqual([['Grass', '']])
  })

  it('commits nothing for a stroke that takes none', async () => {
    const { mounted, onCopiesStroke, model } = await mount(copied, brushOf({ mode: 'erase' }))
    press(mounted, [0, 0, -3], [2, 0, -3])
    release(mounted)
    expect(onCopiesStroke).not.toHaveBeenCalled()
    expect(model().copies).toBe(THREE_COPIES)
  })
})

describe('a stroke that is cut short (issue #489)', () => {
  it('by the browser is kept, as one let go', async () => {
    const { mounted, onCopiesStroke, game } = await mount(sceneOf(GRASS))
    press(mounted, [-1, 0, 3], [1, 0, 3])
    fireEvent.pointerCancel(mounted.canvas, { pointerId: 1 })
    expect(onCopiesStroke).toHaveBeenCalledTimes(1)
    const painted = standing(game()).length

    fireEvent.pointerMove(mounted.canvas, mouseAt(game(), [4, 0, 3]))
    release(mounted)
    expect(standing(game())).toHaveLength(painted)
    expect(onCopiesStroke).toHaveBeenCalledTimes(1)
  })

  it('by a stage built again is dropped: the file and the new stage hold none of it', async () => {
    const { mounted, onCopiesStroke, model } = await mount(sceneOf(GRASS))
    press(mounted, [-1, 0, 3], [1, 0, 3])
    expect(model().copies).not.toBe('')
    mounted.rerender({ epoch: 2 })
    await tick()
    fireEvent.pointerMove(mounted.canvas, mouseAt(liveGame(mounted), [2, 0, 3]))
    release(mounted)
    expect(onCopiesStroke).not.toHaveBeenCalled()
    expect(model().copies).toBe('')
  })
})

describe('a stroke over many copies (issue #489)', () => {
  it('keeps the Game and the root of a Model that has 5,000, and commits once', async () => {
    const many = Array.from({ length: 5000 }, (_, index) => `${(index % 100) - 50} 0 ${-10 - Math.floor(index / 100)} 0 0 0 1 1 1`).join(';')
    const { mounted, onCopiesStroke, model, game } = await mount(sceneOf(box('Grass', {}, { copies: many })))
    const before = { game: game(), root: model().root }

    press(mounted, ...Array.from({ length: 40 }, (_, step): Point => [step / 10 - 2, 0, 3]))
    expect(standing(game()).length).toBeGreaterThan(5008)
    release(mounted)

    expect(game()).toBe(before.game)
    expect(model().root).toBe(before.root)
    expect(onCopiesStroke).toHaveBeenCalledTimes(1)
  })
})
