// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import type { PrefabJson } from '@waica/engine'
import { renderInspector, section } from './inspector-test-support'

afterEach(cleanup)

const LEDGE: PrefabJson = {
  waicaPrefab: 1,
  type: 'tile',
  components: [{ type: 'Sprite' }, { type: 'Solid', props: { width: 3, height: 0.5, oneWay: true } }],
}

it('turns an inline Solid one-way from its Collision section (issue #286)', async () => {
  const user = userEvent.setup()
  const props = renderInspector({
    kind: 'entity',
    sceneName: 'main',
    entity: { name: 'Box', position: [0, 0], components: [{ type: 'Sprite' }, { type: 'Solid' }] },
  })
  const oneWay = within(section('Collision')).getByRole<HTMLInputElement>('checkbox', { name: 'one-way' })

  expect(oneWay.checked).toBe(false)
  await user.click(oneWay)
  expect(props.onProp).toHaveBeenLastCalledWith('Box', 'Solid', 'oneWay', true)
})

it('shows a one-way prefab’s flag on its instance and overrides it there', async () => {
  const user = userEvent.setup()
  const props = renderInspector(
    { kind: 'entity', sceneName: 'main', entity: { name: 'Ledge 1', prefab: 'tiles/ledge' } },
    { prefabs: { 'tiles/ledge': LEDGE } },
  )
  const oneWay = within(section('Collision')).getByRole<HTMLInputElement>('checkbox', { name: 'one-way' })

  expect(oneWay.checked).toBe(true)
  await user.click(oneWay)
  expect(props.onProp).toHaveBeenLastCalledWith('Ledge 1', 'Solid', 'oneWay', false)
  expect(screen.queryByText('no collision — defined by the prefab')).toBeNull()
})
