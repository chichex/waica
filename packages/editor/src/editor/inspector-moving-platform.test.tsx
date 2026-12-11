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
})
