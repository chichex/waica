// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import type { PrefabJson, SceneEntityJson } from '@waica/engine'
import { pathPoints } from '../../../behaviors/src/moving-platform'
import { renderInspector } from './inspector-test-support'

afterEach(cleanup)

// Issue #315: a MovingPlatform's path is a list of points the inspector edits
// one coordinate at a time, with buttons that add a point and drop the last.

function shuttle(path: unknown): SceneEntityJson {
  return {
    name: 'Shuttle',
    position: [0, 0],
    components: [{ type: 'Sprite' }, { type: 'Solid' }, { type: 'MovingPlatform', props: { path, speed: 2 } }],
  }
}

it('edits each coordinate of a path point and writes the whole path', () => {
  const props = renderInspector({ kind: 'entity', sceneName: 'main', entity: shuttle([[4, 0], [4, 2]]) })

  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Path 1 x' }).value).toBe('4')
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Path 2 y' }), { target: { value: '3.5' } })
  expect(props.onProp).toHaveBeenLastCalledWith('Shuttle', 'MovingPlatform', 'path', [[4, 0], [4, 3.5]])
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Path 1 x' }), { target: { value: '-2' } })
  expect(props.onProp).toHaveBeenLastCalledWith('Shuttle', 'MovingPlatform', 'path', [[-2, 0], [4, 2]])
})

it('adds a point one unit right of the last and drops the last, keeping at least one', async () => {
  const user = userEvent.setup()
  const props = renderInspector({ kind: 'entity', sceneName: 'main', entity: shuttle([[0, 4]]) })

  expect(screen.getByRole<HTMLButtonElement>('button', { name: '− last' }).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: '+ point' }))
  expect(props.onProp).toHaveBeenLastCalledWith('Shuttle', 'MovingPlatform', 'path', [[0, 4], [1, 4]])
})

it('drops the last point of a longer path, and reads a broken path as numbers', async () => {
  const user = userEvent.setup()
  const props = renderInspector({ kind: 'entity', sceneName: 'main', entity: shuttle([[1, 'up'], 'x', [2, 2]]) })

  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Path 1 y' }).value).toBe('0')
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Path 2 x' }).value).toBe('0')
  await user.click(screen.getByRole('button', { name: '− last' }))
  expect(props.onProp).toHaveBeenLastCalledWith('Shuttle', 'MovingPlatform', 'path', [[1, 0], [0, 0]])
})

it('shows the path the platform travels, a broken point included', () => {
  const path = [[1, 2], [3], 'x', [Infinity, 0], [0, -1, 9], null]
  renderInspector({ kind: 'entity', sceneName: 'main', entity: shuttle(path) })

  const shown = path.map((_point, index) =>
    (['x', 'y'] as const).map((axis) =>
      Number(screen.getByRole<HTMLInputElement>('spinbutton', { name: `Path ${index + 1} ${axis}` }).value)))
  // pathPoints is what the running platform travels, its start first.
  expect(shown).toEqual(pathPoints(path).slice(1).map(({ x, y }) => [x, y]))
})

it('shows a prefab instance its prefab’s path and overrides it there', () => {
  const lift: PrefabJson = {
    waicaPrefab: 1,
    type: 'tile',
    components: [{ type: 'Solid', props: { oneWay: true } }, { type: 'MovingPlatform', props: { path: [[0, 4]] } }],
  }
  const props = renderInspector(
    { kind: 'entity', sceneName: 'main', entity: { name: 'Lift 1', prefab: 'tiles/lift' } },
    { prefabs: { 'tiles/lift': lift } },
  )

  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Path 1 y' }).value).toBe('4')
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Path 1 y' }), { target: { value: '5' } })
  expect(props.onProp).toHaveBeenLastCalledWith('Lift 1', 'MovingPlatform', 'path', [[0, 5]])
  cleanup()
  const overridden = renderInspector({ kind: 'entity', sceneName: 'main', entity: {
    name: 'Lift 1', prefab: 'tiles/lift', overrides: { MovingPlatform: { path: [[0, 5]] } },
  } }, { prefabs: { 'tiles/lift': lift } })
  fireEvent.click(screen.getByTitle("Reset to the prefab's value"))
  expect(overridden.onResetProp).toHaveBeenCalledWith('Lift 1', 'MovingPlatform', 'path')
  expect(screen.queryByRole('spinbutton', { name: 'Path 1 z' })).toBeNull()
})

it('writes XYZ from the default in a 3D scene and exposes reset on an instance override', async () => {
  const user = userEvent.setup()
  const lift: PrefabJson = { waicaPrefab: 1, type: 'tile', components: [{ type: 'Collider' }, { type: 'MovingPlatform' }] }
  const entity = { name: 'Lift', prefab: 'tiles/lift' }
  const options = { prefabs: { 'tiles/lift': lift } }
  const selection = { kind: 'entity', space: '3d', sceneName: 'main' } as const
  const props = renderInspector({ ...selection, entity }, options, 'third-person')
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Path 1 z' }).value).toBe('0')
  await user.click(screen.getByRole('button', { name: '+ point' }))
  expect(props.onProp).toHaveBeenLastCalledWith('Lift', 'MovingPlatform', 'path', [[4, 0, 0], [5, 0, 0]])
  cleanup()
  const overrides = { MovingPlatform: { path: [[2, 3, 4]] } }
  const instance = renderInspector({ ...selection, entity: { ...entity, overrides } }, options, 'third-person')
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Path 1 z' }), { target: { value: '5' } })
  expect(instance.onProp).toHaveBeenLastCalledWith('Lift', 'MovingPlatform', 'path', [[2, 3, 5]])
  await user.click(screen.getByTitle("Reset to the prefab's value"))
  expect(instance.onResetProp).toHaveBeenCalledWith('Lift', 'MovingPlatform', 'path')
})

it('can author the first XYZ path on a third-person prefab definition', () => {
  const prefab: PrefabJson = { waicaPrefab: 1, type: 'tile', components: [{ type: 'Collider' }, { type: 'MovingPlatform' }] }
  const props = renderInspector({ kind: 'prefab', ref: 'tiles/lift', prefab }, {}, 'third-person')
  const z = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Path 1 z' })
  expect(z.value).toBe('0')
  fireEvent.change(z, { target: { value: '3' } })
  expect(props.onPrefabProp).toHaveBeenLastCalledWith('tiles/lift', 'MovingPlatform', 'path', [[4, 0, 3]])
})

it('does not offer bulk path edits for 2D platforms', () => {
  const entities = [shuttle([[4, 0]]), { ...shuttle([[4, 0]]), name: 'Other shuttle' }]
  renderInspector({ kind: 'multi', sceneName: 'main', entities })
  expect(screen.queryByRole('spinbutton', { name: 'Path 1 x' })).toBeNull()
  expect(screen.queryByRole('button', { name: '+ point' })).toBeNull()
})

it('retains the authored XYZ arity when editing a prefab definition outside a scene', () => {
  const prefab: PrefabJson = { waicaPrefab: 1, type: 'tile', components: [{ type: 'MovingPlatform', props: { path: [[1, 2, 3]] } }] }
  const props = renderInspector({ kind: 'prefab', ref: 'tiles/lift', prefab })
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Path 1 z' }), { target: { value: '-1' } })
  expect(props.onPrefabProp).toHaveBeenLastCalledWith('tiles/lift', 'MovingPlatform', 'path', [[1, 2, -1]])
})

it('retains an authored XY prefab path even in a third-person project', () => {
  const prefab: PrefabJson = { waicaPrefab: 1, type: 'tile', components: [{ type: 'MovingPlatform', props: { path: [[1, 2]] } }] }
  const props = renderInspector({ kind: 'prefab', ref: 'tiles/lift', prefab }, {}, 'third-person')
  expect(screen.queryByRole('spinbutton', { name: 'Path 1 z' })).toBeNull()
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Path 1 y' }), { target: { value: '3' } })
  expect(props.onPrefabProp).toHaveBeenLastCalledWith('tiles/lift', 'MovingPlatform', 'path', [[1, 3]])
})
