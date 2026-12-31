// @vitest-environment happy-dom
import { act, cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { PrefabJson, SceneEntityJson } from '@waica/engine'
import rig from '../../../engine/fixtures/rig.glb?inline'
import { MemFS } from '../fs/project-fs'
import { GlbClipCache } from './glb-clips'
import { renderInspectorWithClips } from './inspector-test-support'

// Issues #460 and #465, ADR 0068 and ADR 0073: the Animator's Layers section.

afterEach(cleanup)

const RIG_PATH = 'src/art/rig.glb'
const ARMS = { bones: ['spine', 'tail'], clip: 'walk' }
const LEGS = { bones: ['leg.L'] }

/** The rig fixture at src/art/rig.glb, read through a clip cache: its clips are idle, walk and jump. */
async function rigCache(): Promise<GlbClipCache> {
  const fs = new MemFS('layers', {})
  await fs.writeFile(RIG_PATH, Uint8Array.from(atob(rig.slice(rig.indexOf(',') + 1)), (char) => char.charCodeAt(0)))
  return new GlbClipCache(fs)
}

/** The Inspector on a character drawing `src` with the given layers, once the glb's clips are read (or found unreadable). */
async function inspect(layers: unknown, src = RIG_PATH) {
  const entity: SceneEntityJson = { name: 'Hero', position: [0, 0, 0], components: [{ type: 'Model', props: { src } }, { type: 'Animator', props: layers === undefined ? {} : { layers } }] }
  const view = renderInspectorWithClips({ kind: 'entity', entity, sceneName: 'main', space: '3d' }, await rigCache())
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return { ...view, user: userEvent.setup() }
}

const section = (): HTMLElement => screen.getByRole('group', { name: 'Layers' })
const card = (name: string): HTMLElement => within(section()).getByRole('group', { name: `Layer ${name}` })
const optionsOf = (select: HTMLElement): string[] => within(select).getAllByRole('option').map((option) => option.textContent ?? '')

describe('the Layers section lists, adds, renames and removes layers (issue #460)', () => {
  it('shows an empty section with its add button without any, and adds one with no bones yet', async () => {
    const { props, user } = await inspect(undefined)
    expect(within(section()).queryAllByRole('group', { name: /^Layer / })).toEqual([])
    await user.click(within(section()).getByRole('button', { name: 'Add layer' }))

    expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'layers', { Layer: { bones: [] } }]])
  })

  it('gives a new layer a name no other has', async () => {
    const { props, user } = await inspect({ Layer: LEGS })
    await user.click(within(section()).getByRole('button', { name: 'Add layer' }))

    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { Layer: LEGS, 'Layer 2': { bones: [] } })
  })

  it('renames a layer on Enter, keeping its place, never to another’s name, and removes one', async () => {
    const { props, user } = await inspect({ arms: ARMS, legs: LEGS })
    const name = within(card('arms')).getByRole('textbox', { name: 'name' })
    await user.clear(name)
    await user.type(name, 'legs{Enter}')
    expect(props.onProp).not.toHaveBeenCalled()
    await user.clear(name)
    await user.type(name, 'torso{Enter}')
    expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'layers', { torso: ARMS, legs: LEGS }]])
    await user.click(within(card('legs')).getByRole('button', { name: 'Remove the legs layer' }))

    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { arms: ARMS })
  })
})

describe('editing a layer (issue #460)', () => {
  it('takes its bones as names between commas, once the field is left or confirmed', async () => {
    const { props, user } = await inspect({ arms: ARMS, legs: LEGS })
    const bones = within(card('arms')).getByRole('textbox', { name: 'bones' })
    expect(bones).toHaveProperty('value', 'spine, tail')
    await user.clear(bones)
    await user.type(bones, 'upperarm.l,  upperarm.r, ')
    expect(props.onProp).not.toHaveBeenCalled()
    await user.tab()
    expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'layers', { arms: { ...ARMS, bones: ['upperarm.l', 'upperarm.r'] }, legs: LEGS }]])
    await user.type(within(card('legs')).getByRole('textbox', { name: 'bones' }), ', leg.R{Enter}')

    expect(props.onProp).toHaveBeenCalledTimes(2)
    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { arms: ARMS, legs: { bones: ['leg.L', 'leg.R'] } })
  })

  it('writes nothing for bones left as they were', async () => {
    const { props, user } = await inspect({ arms: ARMS })
    await user.type(within(card('arms')).getByRole('textbox', { name: 'bones' }), ' {Enter}')
    await user.tab()

    expect(props.onProp).not.toHaveBeenCalled()
  })

  it('offers no clip and the glb’s clips, and leaves the clip out of a layer with none', async () => {
    const { props, user } = await inspect({ arms: ARMS, legs: LEGS })
    const clip = within(card('legs')).getByRole('combobox', { name: 'clip' })
    expect(clip).toHaveProperty('value', '')
    expect(optionsOf(clip)).toEqual(['(none)', 'idle', 'walk', 'jump'])
    await user.selectOptions(clip, 'jump')
    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { arms: ARMS, legs: { ...LEGS, clip: 'jump' } })
    await user.selectOptions(within(card('arms')).getByRole('combobox', { name: 'clip' }), '(none)')

    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { arms: { bones: ARMS.bones }, legs: LEGS })
    expect(props.onProp).toHaveBeenCalledTimes(2)
  })
})

describe('the mode of a layer (issue #465)', () => {
  const modeOf = (name: string): HTMLElement => within(card(name)).getByRole('combobox', { name: 'mode' })

  it('turns a layer into an additive one, on the whole body when it names no bones yet', async () => {
    const { props, user } = await inspect({ Layer: { bones: [] }, arms: ARMS })
    expect(modeOf('Layer')).toHaveProperty('value', 'replace')
    expect(within(card('arms')).queryByRole('combobox', { name: 'reference' })).toBeNull()
    await user.selectOptions(modeOf('Layer'), 'additive')
    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { Layer: { mode: 'additive' }, arms: ARMS })
    await user.selectOptions(modeOf('arms'), 'additive')

    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { Layer: { bones: [] }, arms: { ...ARMS, mode: 'additive' } })
  })

  it('turns an additive one back, without what only it reads', async () => {
    const { props, user } = await inspect({ hit: { ...ARMS, mode: 'additive', reference: 'idle' } })
    expect(modeOf('hit')).toHaveProperty('value', 'additive')
    await user.selectOptions(modeOf('hit'), 'replace')

    expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'layers', { hit: ARMS }]])
  })

  it('shows a stored one there is not as invalid', async () => {
    await inspect({ hit: { ...ARMS, mode: 'Additive' } })

    expect(optionsOf(modeOf('hit'))).toEqual(['"Additive" — invalid ⚠', 'replace', 'additive'])
    expect(modeOf('hit')).toHaveProperty('value', 'invalid')
  })
})

describe('editing an additive layer (issue #465)', () => {
  const HIT = { mode: 'additive', bones: ['spine'], clip: 'jump' }

  it('chooses its reference apart from its clip, and leaves it out', async () => {
    const { props, user } = await inspect({ hit: HIT, lean: { ...HIT, reference: 'walk' } })
    const reference = (name: string): HTMLElement => within(card(name)).getByRole('combobox', { name: 'reference' })
    expect(within(card('hit')).getByRole('combobox', { name: 'clip' })).toHaveProperty('value', 'jump')
    expect(reference('hit')).toHaveProperty('value', '')
    await user.selectOptions(reference('hit'), 'idle')
    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { hit: { ...HIT, reference: 'idle' }, lean: { ...HIT, reference: 'walk' } })
    await user.selectOptions(reference('lean'), '(none)')

    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { hit: HIT, lean: HIT })
  })

  it('takes the whole body once its bones are emptied', async () => {
    const { props, user } = await inspect({ hit: HIT })
    const bones = within(card('hit')).getByRole('textbox', { name: 'bones' })
    await user.clear(bones)
    await user.type(bones, '{Enter}')

    expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'layers', { hit: { mode: 'additive', clip: 'jump' } }]])
  })

  it('says that it takes the whole body only when it stores no bones', async () => {
    await inspect({ hit: { mode: 'additive' }, Layer: { bones: [] } })
    const [whole, unnamed] = ['hit', 'Layer'].map((name) => within(card(name)).getByRole('textbox', { name: 'bones' }))

    expect([whole?.getAttribute('placeholder'), whole?.getAttribute('aria-invalid')]).toEqual(['the whole body', null])
    expect([unnamed?.getAttribute('placeholder'), unnamed?.getAttribute('aria-invalid')]).toEqual(['spine, tail', null])
  })

  it.each([['an empty list', []], ['a text', 'spine'], ['null', null]])('marks stored bones that are %s, which do not play, and takes them out on Enter alone', async (_case, stored) => {
    const { props, user } = await inspect({ hit: { ...HIT, bones: stored } })
    const bones = within(card('hit')).getByRole('textbox', { name: 'bones' })
    expect([bones.getAttribute('placeholder'), bones.getAttribute('aria-invalid')]).toEqual(['spine, tail', 'true'])
    await user.click(bones)
    await user.tab()
    expect(props.onProp).not.toHaveBeenCalled()
    await user.type(bones, '{Enter}')

    expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'layers', { hit: { mode: 'additive', clip: 'jump' } }]])
  })
})

describe('a layer’s clip the glb cannot answer for (issue #460)', () => {
  it('marks a stored one the glb lacks and keeps it through another edit', async () => {
    const { props, user } = await inspect({ arms: { ...ARMS, clip: 'block' } })
    const clip = within(card('arms')).getByRole('combobox', { name: 'clip' })
    expect(clip).toHaveProperty('value', 'block')
    expect(optionsOf(clip)).toEqual(['(none)', 'block — missing ⚠', 'idle', 'walk', 'jump'])
    expect(clip.className).toContain('is-missing')
    await user.type(within(card('arms')).getByRole('textbox', { name: 'bones' }), ', head{Enter}')

    expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'layers', { arms: { bones: ['spine', 'tail', 'head'], clip: 'block' } }]])
  })

  it('marks the row of a clip or a reference the glb lacks, which is what colors its select (issue #465)', async () => {
    await inspect({ hit: { mode: 'additive', clip: 'block', reference: 'gone' }, lean: { mode: 'additive', clip: 'walk' } })
    const marked = (name: string, field: string): boolean => within(card(name)).getByRole('combobox', { name: field }).closest('.ed-blend-point')?.classList.contains('is-missing') ?? false

    expect([marked('hit', 'clip'), marked('hit', 'reference')]).toEqual([true, true])
    expect([marked('lean', 'clip'), marked('lean', 'reference')]).toEqual([false, false])
  })

  it('takes a typed one while the glb is unreadable', async () => {
    const { props, user } = await inspect({ arms: ARMS }, 'src/art/missing.glb')
    await user.type(within(card('arms')).getByRole('textbox', { name: 'clip' }), 'X')

    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'layers', { arms: { ...ARMS, clip: 'walkX' } })
  })
})

describe('the Layers section on prefabs and their instances (issue #460)', () => {
  const prefab: PrefabJson = { waicaPrefab: 1, type: 'object', components: [{ type: 'Model', props: { src: RIG_PATH } }, { type: 'Animator', props: { layers: { arms: ARMS } } }] }

  it('edits a prefab’s layers through the prefab', async () => {
    const { props } = renderInspectorWithClips({ kind: 'prefab', ref: 'objects/hero', prefab }, await rigCache())
    await userEvent.setup().click(within(card('arms')).getByRole('button', { name: 'Remove the arms layer' }))

    expect(props.onPrefabProp).toHaveBeenCalledWith('objects/hero', 'Animator', 'layers', {})
  })

  it('marks an instance’s override of the layers and resets it', async () => {
    const entity: SceneEntityJson = { name: 'Hero 1', prefab: 'objects/hero', overrides: { Animator: { layers: { arms: LEGS } } } }
    const { props } = renderInspectorWithClips({ kind: 'entity', entity, sceneName: 'main', space: '3d' }, await rigCache(), { prefabs: { 'objects/hero': prefab } })
    await userEvent.setup().click(within(section()).getByTitle("Reset to the prefab's value"))

    expect(props.onResetProp).toHaveBeenCalledWith('Hero 1', 'Animator', 'layers')
  })
})
