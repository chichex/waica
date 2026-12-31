// @vitest-environment happy-dom
// The sky of a 3D scene in the scene Inspector (issue #481).
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import type { SceneJson, SceneLightingJson } from '@waica/engine'
import { HERO_ART } from '../inspector-test-support'
import { BARE, field, mountSceneInspector } from './test-scene-inspector'

afterEach(cleanup)

const SIDES = ['+X', '-X', '+Y', '-Y', '+Z', '-Z']
const lit = (lighting: SceneLightingJson): SceneJson => ({ ...BARE, render: { space: '3d', lighting } })
/** The sky the last edit left in the scene. */
const skyOf = (scenes: SceneJson[]): unknown => scenes.at(-1)?.render?.lighting?.sky

it('is a selector of 3D scenes only, which writes render.lighting.sky alone and removes it with none', async () => {
  mountSceneInspector()
  expect(screen.queryByLabelText('Sky')).toBeNull()
  cleanup()

  const environment = { image: HERO_ART.uri, intensity: 2 }
  const scenes = mountSceneInspector(lit({ environment }))
  const user = userEvent.setup()
  const written = (): unknown => scenes.at(-1)?.render
  expect(field('Sky').value).toBe('none')
  expect(screen.queryByLabelText('Sky rotation')).toBeNull()

  await user.selectOptions(field('Sky'), 'equirectangular')
  expect(written()).toStrictEqual({ space: '3d', lighting: { environment, sky: { rotation: 0, intensity: 1 } } })
  expect(screen.queryByRole('group', { name: 'Sky +X' })).toBeNull()
  // The Environment already has its image: the only picker still empty is the sky's.
  await user.click(screen.getByRole('button', { name: 'Choose image…' }))
  await user.click(screen.getByTitle(HERO_ART.label))
  expect(written()).toStrictEqual({ space: '3d', lighting: { environment, sky: { rotation: 0, intensity: 1, image: HERO_ART.uri } } })
  await user.selectOptions(field('Sky'), 'none')
  expect(written()).toStrictEqual({ space: '3d', lighting: { environment } })
})

it('turns with no limits, takes an intensity from 0 to 4, and keeps both when its image goes or it is of another kind', async () => {
  const scenes = mountSceneInspector(lit({ sky: { image: HERO_ART.uri } }))
  const user = userEvent.setup()
  expect([field('Sky').value, field('Sky rotation').value, field('Sky intensity').value]).toEqual(['equirectangular', '0', '1'])
  fireEvent.change(field('Sky rotation'), { target: { value: '-450' } })
  fireEvent.change(field('Sky intensity'), { target: { value: '9' } })
  expect(skyOf(scenes)).toStrictEqual({ image: HERO_ART.uri, rotation: -450, intensity: 4 })

  await user.click(screen.getByRole('button', { name: /hero\.png/ }))
  await user.click(screen.getByRole('button', { name: 'Clear image' }))
  expect(skyOf(scenes)).toStrictEqual({ rotation: -450, intensity: 4 })
  await user.selectOptions(field('Sky'), 'cube')
  expect(skyOf(scenes)).toStrictEqual({ rotation: -450, intensity: 4, faces: ['', '', '', '', '', ''] })
})

it('takes a negative rotation typed key by key', async () => {
  const scenes = mountSceneInspector(lit({ sky: { image: HERO_ART.uri } }))
  await userEvent.setup().type(field('Sky rotation'), '-90', { initialSelectionStart: 0, initialSelectionEnd: 1 })
  expect(field('Sky rotation').value).toBe('-90')
  expect(skyOf(scenes)).toStrictEqual({ image: HERO_ART.uri, rotation: -90 })
})

it('has a row for each side of a cube map, which writes its own place among the faces', async () => {
  const scenes = mountSceneInspector(lit({ sky: { faces: [] } }))
  const user = userEvent.setup()
  const chosen = SIDES.map(() => '')
  for (const [index, side] of SIDES.entries()) {
    const row = within(screen.getByRole('group', { name: `Sky ${side}` }))
    await user.click(row.getByRole('button', { name: 'Choose image…' }))
    await user.click(row.getByTitle(HERO_ART.label))
    chosen[index] = HERO_ART.uri
    expect(skyOf(scenes)).toStrictEqual({ rotation: 0, intensity: 1, faces: chosen })
  }
  await user.selectOptions(field('Sky'), 'equirectangular')
  expect(skyOf(scenes)).toStrictEqual({ rotation: 0, intensity: 1 })
})
