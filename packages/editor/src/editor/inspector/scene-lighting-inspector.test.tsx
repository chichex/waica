// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it } from 'vitest'
import type { SceneJson, ScenePostJson } from '@waica/engine'
import { setRenderProp } from '../../scene/ops'
import { HERO_ART, JUMP_SOUND } from '../inspector-test-support'
import { RefTargetsContext, referenceContextFor } from './ref-targets-context'
import { SceneInspector } from './SceneInspector'

afterEach(cleanup)

const BARE: SceneJson = { waicaScene: 3, entities: [] }

/** What the Inspector gives its pickers: a project with one image and one sound. */
const TARGETS = referenceContextFor({
  selection: null,
  prefabs: {},
  stats: {},
  actions: {},
  art: [HERO_ART, JUMP_SOUND],
  urlFor: (uri) => uri,
  onImportArt: async () => {},
})

/** The inspector over a live scene, committing each render edit through the editor's own op. */
function Harness({ initial, onScene }: { initial: SceneJson; onScene: (scene: SceneJson) => void }) {
  const [scene, setScene] = useState(initial)
  return (
    <RefTargetsContext.Provider value={TARGETS}>
      <SceneInspector
        scene={scene}
        onRenderProp={(key, value) => {
          const next = setRenderProp(scene, key, value)
          onScene(next)
          setScene(next)
        }}
      />
    </RefTargetsContext.Provider>
  )
}

function mount(initial: SceneJson = BARE): SceneJson[] {
  const scenes: SceneJson[] = []
  render(<Harness initial={initial} onScene={(scene) => scenes.push(scene)} />, { reactStrictMode: true })
  return scenes
}

const THREE_D: SceneJson = { ...BARE, render: { space: '3d' } }

const checkbox = (name: string): HTMLInputElement => screen.getByRole<HTMLInputElement>('checkbox', { name })
const field = (name: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(name)

it('scene lighting (CA-13): off by default; turning it on writes full white ambient, off removes it', async () => {
  const scenes = mount()
  const user = userEvent.setup()
  expect(checkbox('Scene lighting').checked).toBe(false)
  expect(screen.queryByLabelText('Ambient intensity')).toBeNull()

  await user.click(checkbox('Scene lighting'))
  expect(scenes.at(-1)?.render).toEqual({ lighting: { ambient: { color: '#ffffff', intensity: 1 } } })

  await user.click(checkbox('Scene lighting'))
  expect(scenes.at(-1)?.render).toBeUndefined()
})

it('scene lighting (CA-13): edits the ambient color and intensity, clamping the intensity to 0..1', () => {
  const scenes = mount({ ...BARE, render: { sort: 'y', lighting: { ambient: { color: '#203040', intensity: 0.3 } } } })
  expect(field('Ambient intensity').value).toBe('0.3')
  expect(field('Ambient color').value).toBe('#203040')

  fireEvent.change(field('Ambient intensity'), { target: { value: '0.6' } })
  expect(scenes.at(-1)?.render).toEqual({ sort: 'y', lighting: { ambient: { color: '#203040', intensity: 0.6 } } })

  fireEvent.change(field('Ambient intensity'), { target: { value: '4' } })
  expect(scenes.at(-1)?.render?.lighting?.ambient?.intensity).toBe(1)

  fireEvent.change(field('Ambient color'), { target: { value: '#ff8800' } })
  expect(scenes.at(-1)?.render?.lighting?.ambient).toEqual({ color: '#ff8800', intensity: 1 })
})

it('environment (issue #447): turning it on, its intensity and its image write render.lighting.environment alone', async () => {
  const scenes = mount({ ...THREE_D, render: { space: '3d', shadows: { quality: 'low' } } })
  const user = userEvent.setup()
  const written = (): unknown => scenes.at(-1)?.render
  const rest = { space: '3d', shadows: { quality: 'low' } }
  expect(checkbox('Environment').checked).toBe(false)
  expect(screen.queryByLabelText('Environment intensity')).toBeNull()

  await user.click(checkbox('Environment'))
  expect(written()).toStrictEqual({ ...rest, lighting: { environment: { intensity: 1 } } })
  fireEvent.change(field('Environment intensity'), { target: { value: '9' } })
  expect(written()).toStrictEqual({ ...rest, lighting: { environment: { intensity: 4 } } })

  await user.click(screen.getByRole('button', { name: 'Choose image…' }))
  expect(screen.queryByTitle(JUMP_SOUND.label)).toBeNull()
  await user.click(screen.getByTitle(HERO_ART.label))
  expect(written()).toStrictEqual({ ...rest, lighting: { environment: { intensity: 4, image: HERO_ART.uri } } })

  await user.click(screen.getByRole('button', { name: /hero\.png/ }))
  await user.click(screen.getByRole('button', { name: 'Clear image' }))
  expect(written()).toStrictEqual({ ...rest, lighting: { environment: { intensity: 4 } } })
  await user.click(checkbox('Environment'))
  expect(written()).toStrictEqual(rest)
})

it('environment (issue #447): it and the Ambient Light turn on and off apart, and with both off the block goes', async () => {
  const environment = { image: HERO_ART.uri, intensity: 2 }
  const ambient = { color: '#ffffff', intensity: 1 }
  const scenes = mount({ ...THREE_D, render: { space: '3d', lighting: { environment } } })
  const user = userEvent.setup()
  const written = (): unknown => scenes.at(-1)?.render
  expect(checkbox('Scene lighting').checked).toBe(false)
  expect(screen.queryByLabelText('Ambient intensity')).toBeNull()
  expect(screen.queryByLabelText('Ambient color')).toBeNull()

  await user.click(checkbox('Scene lighting'))
  expect(written()).toStrictEqual({ space: '3d', lighting: { environment, ambient } })
  await user.click(checkbox('Environment'))
  expect(written()).toStrictEqual({ space: '3d', lighting: { ambient } })
  await user.click(checkbox('Environment'))
  await user.click(checkbox('Scene lighting'))
  expect(written()).toStrictEqual({ space: '3d', lighting: { environment: { intensity: 1 } } })
  await user.click(checkbox('Environment'))
  expect(written()).toStrictEqual({ space: '3d' })
})

it('environment (issue #447): a 2D scene has no switch for it', () => {
  mount()
  expect(screen.queryByRole('checkbox', { name: 'Environment' })).toBeNull()
})

it('fog (issue #476): a switch of 3D scenes only, which writes render.lighting.fog alone and off removes it', async () => {
  mount()
  expect(screen.queryByRole('checkbox', { name: 'Fog' })).toBeNull()
  cleanup()

  const environment = { intensity: 2 }
  const scenes = mount({ ...BARE, render: { space: '3d', lighting: { environment } } })
  const user = userEvent.setup()
  const written = (): unknown => scenes.at(-1)?.render
  expect(checkbox('Fog').checked).toBe(false)
  expect(screen.queryByLabelText('Fog kind')).toBeNull()

  await user.click(checkbox('Fog'))
  expect(written()).toStrictEqual({ space: '3d', lighting: { environment, fog: { kind: 'linear', near: 20, far: 100 } } })
  await user.click(checkbox('Fog'))
  expect(written()).toStrictEqual({ space: '3d', lighting: { environment } })
})

/** The fog the last edit left in the scene. */
const fogOf = (scenes: SceneJson[]): unknown => scenes.at(-1)?.render?.lighting?.fog

it('fog (issue #476): shows the defaults it takes, edits the numbers of its kind and drops them with the kind', async () => {
  const scenes = mount({ ...BARE, render: { space: '3d', lighting: { fog: {} } } })
  const user = userEvent.setup()
  expect([field('Fog kind').value, field('Fog start').value, field('Fog end').value]).toEqual(['linear', '20', '100'])
  expect(screen.queryByLabelText('Fog density')).toBeNull()
  fireEvent.change(field('Fog start'), { target: { value: '-5' } })
  fireEvent.change(field('Fog end'), { target: { value: '60' } })
  expect(fogOf(scenes)).toStrictEqual({ near: 0, far: 60 })

  await user.selectOptions(field('Fog kind'), 'exponential')
  expect(fogOf(scenes)).toStrictEqual({ kind: 'exponential', density: 0.02 })
  expect(screen.queryByLabelText('Fog start')).toBeNull()
  fireEvent.change(field('Fog density'), { target: { value: '3' } })
  expect(fogOf(scenes)).toStrictEqual({ kind: 'exponential', density: 1 })
  await user.selectOptions(field('Fog kind'), 'linear')
  expect(fogOf(scenes)).toStrictEqual({ kind: 'linear', near: 20, far: 100 })
})

it('fog (issue #476): its own color is optional, stays with another kind, and off leaves no color but the fog', async () => {
  const scenes = mount({ ...BARE, render: { space: '3d', lighting: { fog: {} } } })
  const user = userEvent.setup()
  expect(checkbox('Own fog color').checked).toBe(false)
  expect(screen.queryByLabelText('Fog color')).toBeNull()
  await user.click(checkbox('Own fog color'))
  fireEvent.change(field('Fog color'), { target: { value: '#204060' } })
  expect(fogOf(scenes)).toStrictEqual({ color: '#204060' })
  await user.selectOptions(field('Fog kind'), 'exponential')
  expect(fogOf(scenes)).toStrictEqual({ kind: 'exponential', density: 0.02, color: '#204060' })
  await user.click(checkbox('Own fog color'))
  expect(fogOf(scenes)).toStrictEqual({ kind: 'exponential', density: 0.02 })
})

it('post effects (CA-13): a vignette turns on with defaults and edits its intensity and radius', async () => {
  const scenes = mount()
  await userEvent.setup().click(checkbox('Vignette'))
  expect(scenes.at(-1)?.render).toEqual({ post: { vignette: { intensity: 0.5, radius: 0.5 } } })

  fireEvent.change(field('Vignette intensity'), { target: { value: '0.8' } })
  fireEvent.change(field('Vignette radius'), { target: { value: '0.2' } })
  expect(scenes.at(-1)?.render).toEqual({ post: { vignette: { intensity: 0.8, radius: 0.2 } } })
})

it.each([
  { space: '2d', scene: BARE, rest: {} },
  { space: '3d', scene: THREE_D, rest: { space: '3d' } },
])('post effects (issue #434): exposure and gamma edit render.post in a $space scene, clamped, and 1 removes each', ({ scene, rest }) => {
  const scenes = mount(scene)
  expect([field('Exposure').value, field('Gamma').value]).toEqual(['1', '1'])

  fireEvent.change(field('Exposure'), { target: { value: '2.5' } })
  fireEvent.change(field('Gamma'), { target: { value: '9' } })
  expect(scenes.at(-1)?.render).toEqual({ ...rest, post: { exposure: 2.5, gamma: 4 } })

  fireEvent.change(field('Exposure'), { target: { value: '1' } })
  expect(scenes.at(-1)?.render).toEqual({ ...rest, post: { gamma: 4 } })
  fireEvent.change(field('Gamma'), { target: { value: '1' } })
  expect(scenes.at(-1)?.render?.post).toBeUndefined()
})

it('post effects (issue #434): a gamma below 1 can be typed key by key', async () => {
  const scenes = mount()
  await userEvent.setup().type(field('Gamma'), '0.5', { initialSelectionStart: 0, initialSelectionEnd: 1 })
  expect(field('Gamma').value).toBe('0.5')
  expect(scenes.at(-1)?.render).toEqual({ post: { gamma: 0.5 } })
})

it('post effects (issue #434): high dynamic range is a switch of 3D scenes only', async () => {
  mount()
  expect(screen.queryByRole('checkbox', { name: 'High dynamic range' })).toBeNull()
  cleanup()

  const scenes = mount(THREE_D)
  const user = userEvent.setup()
  expect(checkbox('High dynamic range').checked).toBe(false)
  await user.click(checkbox('High dynamic range'))
  expect(scenes.at(-1)?.render).toEqual({ space: '3d', post: { hdr: true } })
  await user.click(checkbox('High dynamic range'))
  expect(scenes.at(-1)?.render).toEqual({ space: '3d' })
})

const BLOOM_FIELDS = ['Bloom intensity', 'Bloom radius', 'Bloom threshold']
/** The Post Effects the last edit left in the scene. */
const postOf = (scenes: SceneJson[]): ScenePostJson | undefined => scenes.at(-1)?.render?.post
const bloomValues = (): (string | undefined)[] => BLOOM_FIELDS.map((name) => screen.queryByLabelText<HTMLInputElement>(name)?.value)

it('post effects (issue #442): bloom is a switch of 3D scenes only, which needs high dynamic range', () => {
  mount()
  expect(screen.queryByRole('checkbox', { name: 'Bloom' })).toBeNull()
  cleanup()

  mount(THREE_D)
  expect(checkbox('Bloom').disabled).toBe(true)
  cleanup()

  // Written by hand: validate_project rejects it, and the engine draws no bloom.
  mount({ ...BARE, render: { space: '3d', post: { bloom: { intensity: 2 } } } })
  expect(checkbox('Bloom').disabled).toBe(true)
  expect(bloomValues()).toEqual([undefined, undefined, undefined])
})

it('post effects (issue #442): bloom turns on with the engine defaults, edits each field, and goes with high dynamic range', async () => {
  const scenes = mount({ ...BARE, render: { space: '3d', post: { hdr: true, exposure: 2 } } })
  const user = userEvent.setup()
  await user.click(checkbox('Bloom'))
  expect(postOf(scenes)).toEqual({ hdr: true, exposure: 2, bloom: { intensity: 0.5, radius: 0.5, threshold: 1 } })

  fireEvent.change(field('Bloom intensity'), { target: { value: '9' } })
  fireEvent.change(field('Bloom radius'), { target: { value: '0.8' } })
  fireEvent.change(field('Bloom threshold'), { target: { value: '30' } })
  expect(postOf(scenes)?.bloom).toEqual({ intensity: 4, radius: 0.8, threshold: 30 })
  fireEvent.change(field('Bloom threshold'), { target: { value: '-1' } })
  expect(postOf(scenes)?.bloom).toEqual({ intensity: 4, radius: 0.8, threshold: 0 })

  const edits = scenes.length
  await user.click(checkbox('High dynamic range'))
  expect(scenes).toHaveLength(edits + 1)
  expect(postOf(scenes)).toEqual({ exposure: 2 })
})

it('post effects (issue #442): a partial bloom shows the engine defaults it takes, and off removes it alone', async () => {
  const scenes = mount({ ...BARE, render: { space: '3d', post: { hdr: true, bloom: {} } } })
  expect(bloomValues()).toEqual(['0.5', '0.5', '1'])
  await userEvent.setup().click(checkbox('Bloom'))
  expect(postOf(scenes)).toEqual({ hdr: true })
})

it('post effects (issue #451): ambient occlusion is a switch of 3D scenes only, which turns on with the engine defaults and edits each field', async () => {
  mount()
  expect(screen.queryByRole('checkbox', { name: 'Ambient occlusion' })).toBeNull()
  cleanup()

  const scenes = mount({ ...BARE, render: { space: '3d', post: { exposure: 2 } } })
  const user = userEvent.setup()
  expect(checkbox('Ambient occlusion').checked).toBe(false)
  expect(screen.queryByLabelText('Occlusion radius')).toBeNull()
  await user.click(checkbox('Ambient occlusion'))
  expect(postOf(scenes)).toEqual({ exposure: 2, ambientOcclusion: { intensity: 1, radius: 0.5 } })

  fireEvent.change(field('Occlusion intensity'), { target: { value: '9' } })
  fireEvent.change(field('Occlusion radius'), { target: { value: '0.8' } })
  expect(postOf(scenes)?.ambientOcclusion).toEqual({ intensity: 2, radius: 0.8 })
  fireEvent.change(field('Occlusion radius'), { target: { value: '-1' } })
  expect(postOf(scenes)?.ambientOcclusion).toEqual({ intensity: 2, radius: 0 })

  await user.click(checkbox('Ambient occlusion'))
  expect(postOf(scenes)).toEqual({ exposure: 2 })
})

it('post effects (issue #451): a partial ambient occlusion shows the engine defaults it takes', () => {
  mount({ ...BARE, render: { space: '3d', post: { ambientOcclusion: { radius: 2 } } } })
  expect([field('Occlusion intensity').value, field('Occlusion radius').value]).toEqual(['1', '2'])
})

it('post effects (CA-13): a color grade edits tint, contrast and saturation, and the last effect off removes post', async () => {
  const scenes = mount({ ...BARE, render: { post: { vignette: { intensity: 0.5, radius: 0.5 } } } })
  const user = userEvent.setup()
  await user.click(checkbox('Color grade'))
  expect(scenes.at(-1)?.render?.post).toEqual({
    vignette: { intensity: 0.5, radius: 0.5 },
    colorGrade: { tint: '#ffffff', contrast: 1, saturation: 1 },
  })

  fireEvent.change(field('Grade tint'), { target: { value: '#ffeedd' } })
  fireEvent.change(field('Contrast'), { target: { value: '1.4' } })
  fireEvent.change(field('Saturation'), { target: { value: '0' } })
  expect(scenes.at(-1)?.render?.post?.colorGrade).toEqual({ tint: '#ffeedd', contrast: 1.4, saturation: 0 })

  await user.click(checkbox('Vignette'))
  await user.click(checkbox('Color grade'))
  expect(scenes.at(-1)?.render).toBeUndefined()
})
