// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { SceneComponentJson, SceneEntityJson } from '@waica/engine'
import rig from '../../../engine/fixtures/rig.glb?inline'
import { clipsGlb, turning } from '../../../engine/src/test-glb'
import { MemFS } from '../fs/project-fs'
import { GlbClipCache } from './glb-clips'
import { HERO_ART, renderInspector, renderInspectorWithClips } from './inspector-test-support'
import type { ArtItem } from './use-project-art'

// Issue #441: the Animator's animation files, a list of the project's models,
// and their clips offered wherever the model's are.

afterEach(cleanup)

const model = (name: string): ArtItem => ({ label: name, url: `blob:${name}`, uri: `src/art/${name}`, path: `src/art/${name}`, kind: 'model' })
const [MOVES, FIGHT, DANCE] = ['src/art/moves.glb', 'src/art/fight.glb', 'src/art/dance.glb']
const ART = [HERO_ART, model('moves.glb'), model('fight.glb'), model('dance.glb')]

const animated = (animationFiles: unknown, name = 'Hero'): SceneEntityJson => ({ name, components: [{ type: 'Animator', props: { animationFiles } }] })

/** The Inspector on a character whose Animator has the given animation files. */
const inspect = (animationFiles: unknown) => renderInspector({ kind: 'entity', sceneName: 'main', entity: animated(animationFiles) }, { art: ART })

const files = (): HTMLElement => screen.getByRole('group', { name: 'Animation files' })
const file = (index: number): HTMLSelectElement => within(files()).getByRole('combobox', { name: `Animation files ${index}` })
const addFile = (uri: string): boolean => fireEvent.change(within(files()).getByRole('combobox', { name: 'Add to Animation files' }), { target: { value: uri } })
const press = (name: string): boolean => fireEvent.click(within(files()).getByRole('button', { name }))
const optionsOf = (select: HTMLElement): (string | null)[] => within(select).getAllByRole('option').map((option) => option.textContent)

describe('editing the animation files row (issue #441)', () => {
  it('adds the chosen model at the end, with one commit', () => {
    const props = inspect([MOVES])
    expect(optionsOf(within(files()).getByRole('combobox', { name: 'Add to Animation files' }))).toEqual(['add a file…', 'moves.glb', 'fight.glb', 'dance.glb'])

    addFile(FIGHT)

    expect(props.onProp).toHaveBeenCalledTimes(1)
    expect(props.onProp).toHaveBeenCalledWith('Hero', 'Animator', 'animationFiles', [MOVES, FIGHT])
  })

  it('moves, replaces and removes a file, writing the whole list once per change', () => {
    const props = inspect([MOVES, FIGHT, DANCE])
    const written = (): unknown => props.onProp.mock.lastCall?.[3]

    press('Move Animation files 3 up')
    expect(written()).toEqual([MOVES, DANCE, FIGHT])
    press('Move Animation files 1 down')
    expect(written()).toEqual([FIGHT, MOVES, DANCE])
    fireEvent.change(file(1), { target: { value: DANCE } })
    expect(written()).toEqual([DANCE, FIGHT, DANCE])
    press('Remove Animation files 2')
    expect(written()).toEqual([MOVES, DANCE])
    expect(props.onProp).toHaveBeenCalledTimes(4)
  })

  it('keeps the first file from moving up and the last from moving down', () => {
    inspect([MOVES, FIGHT])
    const disabled = (name: string): boolean => within(files()).getByRole<HTMLButtonElement>('button', { name }).disabled

    expect(['Move Animation files 1 up', 'Move Animation files 1 down', 'Move Animation files 2 up', 'Move Animation files 2 down'].map(disabled)).toEqual([true, false, false, true])
  })
})

describe('what the animation files row shows (issue #441)', () => {
  it('marks a file the project does not have as missing, and offers no empty choice for a file', () => {
    inspect([MOVES, 'src/art/gone.glb'])

    expect(file(2).value).toBe('src/art/gone.glb')
    expect(file(2).className).toContain('is-missing')
    expect(optionsOf(file(2))).toEqual(['src/art/gone.glb — missing ⚠', 'moves.glb', 'fight.glb', 'dance.glb'])
    expect(optionsOf(file(1))).toEqual(['moves.glb', 'fight.glb', 'dance.glb'])
  })

  it.each([
    ['a value that is not a list', MOVES, []],
    ['entries that are not files', ['', 3, MOVES], [MOVES]],
  ])('ignores %s, as the engine does', (_case, value, listed) => {
    const props = inspect(value)
    expect(within(files()).queryAllByRole('button', { name: /^Remove/ })).toHaveLength(listed.length)

    addFile(FIGHT)
    expect(props.onProp).toHaveBeenCalledWith('Hero', 'Animator', 'animationFiles', [...listed, FIGHT])
  })
})

describe('the bone map of each animation file (issue #449)', () => {
  const BONE_MAPS = { mixamo: { hips: 'root', bones: {} }, library: { hips: 'root', bones: {} } }
  const mapped = (animationFiles: unknown) =>
    renderInspector({ kind: 'entity', sceneName: 'main', entity: animated(animationFiles) }, { art: ART, boneMaps: BONE_MAPS })
  const boneMap = (index: number): HTMLSelectElement => within(files()).getByRole('combobox', { name: `Bone map of Animation files ${index}` })

  it('is chosen among the project’s, writing it beside the file, and back to none, writing the file alone', () => {
    const props = mapped([MOVES, { file: FIGHT, boneMap: 'mixamo' }])
    expect(optionsOf(boneMap(1))).toEqual(['none', 'mixamo', 'library'])
    expect([boneMap(1).value, boneMap(2).value]).toEqual(['', 'mixamo'])

    fireEvent.change(boneMap(1), { target: { value: 'library' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'animationFiles', [{ file: MOVES, boneMap: 'library' }, { file: FIGHT, boneMap: 'mixamo' }])
    fireEvent.change(boneMap(2), { target: { value: '' } })
    expect(props.onProp).toHaveBeenLastCalledWith('Hero', 'Animator', 'animationFiles', [MOVES, FIGHT])
  })

  it('goes with its file as files move, are added and are removed', () => {
    const props = mapped([{ file: MOVES, boneMap: 'mixamo' }, FIGHT])
    const written = (): unknown => props.onProp.mock.lastCall?.[3]

    press('Move Animation files 1 down')
    expect(written()).toEqual([FIGHT, { file: MOVES, boneMap: 'mixamo' }])
    addFile(DANCE)
    expect(written()).toEqual([{ file: MOVES, boneMap: 'mixamo' }, FIGHT, DANCE])
    press('Remove Animation files 2')
    expect(written()).toEqual([{ file: MOVES, boneMap: 'mixamo' }])
  })

  it('is marked missing when the project no longer has it', () => {
    mapped([{ file: MOVES, boneMap: 'gone' }])

    expect(boneMap(1).className).toContain('is-missing')
    expect(optionsOf(boneMap(1))).toEqual(['none', 'gone — missing ⚠', 'mixamo', 'library'])
  })
})

describe('the as of an animation file through the edits of the list (issue #558)', () => {
  const BONE_MAPS = { mixamo: { hips: 'root', bones: {} } }
  const named = (animationFiles: unknown) =>
    renderInspector({ kind: 'entity', sceneName: 'main', entity: animated(animationFiles) }, { art: ART, boneMaps: BONE_MAPS })
  const boneMapOfFirst = (): HTMLElement => within(files()).getByRole('combobox', { name: 'Bone map of Animation files 1' })
  const TROT = { file: MOVES, as: 'trot' }

  it('stays with its entry as files move, are added and removed, and as its file changes', () => {
    const props = named([TROT, FIGHT])
    const written = (): unknown => props.onProp.mock.lastCall?.[3]

    press('Move Animation files 1 down')
    expect(written()).toStrictEqual([FIGHT, TROT])
    addFile(DANCE)
    expect(written()).toStrictEqual([TROT, FIGHT, DANCE])
    press('Remove Animation files 2')
    expect(written()).toStrictEqual([TROT])
    fireEvent.change(file(1), { target: { value: DANCE } })
    expect(written()).toStrictEqual([{ file: DANCE, as: 'trot' }, FIGHT])
  })

  it('stays as a bone map is chosen and taken off', () => {
    const chosen = named([TROT])
    fireEvent.change(boneMapOfFirst(), { target: { value: 'mixamo' } })
    expect(chosen.onProp.mock.lastCall?.[3]).toStrictEqual([{ file: MOVES, boneMap: 'mixamo', as: 'trot' }])
    cleanup()

    const taken = named([{ file: MOVES, boneMap: 'mixamo', as: 'trot' }])
    fireEvent.change(boneMapOfFirst(), { target: { value: '' } })
    expect(taken.onProp.mock.lastCall?.[3]).toStrictEqual([TROT])
  })
})

describe('the animation files of several entities at once (issue #441)', () => {
  it('writes the whole list to every selected entity, saying when they differ', () => {
    const props = renderInspector({ kind: 'multi', sceneName: 'main', entities: [animated([MOVES], 'A'), animated([MOVES], 'B')] }, { art: ART })
    addFile(FIGHT)

    expect(props.onMultiProp).toHaveBeenCalledTimes(1)
    expect(props.onMultiProp).toHaveBeenCalledWith(['A', 'B'], 'Animator', 'animationFiles', [MOVES, FIGHT])
    cleanup()

    renderInspector({ kind: 'multi', sceneName: 'main', entities: [animated([MOVES], 'A'), animated([FIGHT], 'B')] }, { art: ART })
    expect(screen.getByRole('group', { name: 'Animation files (mixed)' })).toBeDefined()
  })
})

const RIG = 'src/art/rig.glb'
const MACHINE: SceneComponentJson = { type: 'StateMachine', props: { role: 'player', initial: 'idle', states: { idle: { clip: 'wave' }, run: { clip: 'Run' } } } }

/** The Inspector on a rig character once its files are read: the rig (idle, walk, jump), MOVES, with a walk of its own and a wave, and FIGHT and DANCE, with one clip of the same name each. */
async function inspectRig(animator: Record<string, unknown>) {
  const fs = new MemFS('animation-files', {})
  await fs.writeFile(RIG, Uint8Array.from(atob(rig.slice(rig.indexOf(',') + 1)), (char) => char.charCodeAt(0)))
  await fs.writeFile(MOVES, new Uint8Array(clipsGlb([turning('walk', ['leg.L']), turning('wave', ['leg.L'])])))
  for (const path of [FIGHT, DANCE]) await fs.writeFile(path, new Uint8Array(clipsGlb([turning('mixamo.com', ['leg.L'])])))
  const entity: SceneEntityJson = { name: 'Hero', components: [{ type: 'Model', props: { src: RIG } }, { type: 'Animator', props: animator }, MACHINE] }
  const { props } = renderInspectorWithClips({ kind: 'entity', entity, sceneName: 'main', space: '3d' }, new GlbClipCache(fs))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return props
}

describe('the clips of the animation files in the Inspector (issue #441)', () => {
  const CLIPS = ['idle', 'walk', 'jump', 'wave']
  const MOVE = { param: 'speed', points: [{ clip: 'wave', at: 0 }] }
  const pointClip = (): HTMLInputElement | HTMLSelectElement => within(screen.getByRole('group', { name: 'Move points' })).getByLabelText('clip')

  it('are offered after the model’s own, once each, for the initial clip, an override and a blend point, and checked for a state', async () => {
    await inspectRig({ animationFiles: [MOVES], blends: { Move: MOVE } })

    expect(optionsOf(screen.getByRole('combobox', { name: 'Initial clip' }))).toEqual(['(none)', ...CLIPS, 'Move'])
    expect(optionsOf(screen.getByRole('combobox', { name: 'Add override' }))).toEqual(['add override…', ...CLIPS, 'Move'])
    expect(optionsOf(pointClip())).toEqual(CLIPS)
    expect(screen.getByTitle(/no clip named "Run"/)).toBeDefined()
    expect(screen.queryByTitle(/no clip named "wave"/)).toBeNull()
  })

  it.each([
    ['an archetype’s own model', 'waica:dance'],
    ['a missing file', 'src/art/missing.glb'],
  ])('are unknown while the list holds %s: a clip is typed, the ones that were read suggested, and nothing is marked missing', async (_case, unread) => {
    const props = await inspectRig({ animationFiles: [MOVES, unread], clips: { Fly: {} }, blends: { Move: MOVE } })
    const inputs = [screen.getByLabelText('Initial clip'), screen.getByLabelText('Add override'), pointClip()]

    for (const input of inputs) {
      expect(input.tagName).toBe('INPUT')
      const suggested = document.getElementById(input.getAttribute('list') ?? '')?.querySelectorAll('option') ?? []
      expect([...suggested].map((option) => option.value)).toEqual(CLIPS)
    }
    fireEvent.change(screen.getByLabelText('Initial clip'), { target: { value: 'Dance' } })
    expect(props.onProp).toHaveBeenCalledWith('Hero', 'Animator', 'initialClip', 'Dance')
    expect(screen.getByRole('group', { name: 'Fly' })).toBeDefined()
    expect(screen.queryByTitle(/has no clip named/)).toBeNull()
  })

  it('include the ones of a file with a bone map (issue #449)', async () => {
    await inspectRig({ animationFiles: [{ file: MOVES, boneMap: 'mixamo' }] })

    expect(optionsOf(screen.getByRole('combobox', { name: 'Initial clip' }))).toEqual(['(none)', ...CLIPS])
  })

  it('ignore an animationFiles that is not a list', async () => {
    await inspectRig({ animationFiles: MOVES })

    expect(optionsOf(screen.getByRole('combobox', { name: 'Initial clip' }))).toEqual(['(none)', 'idle', 'walk', 'jump'])
  })
})

describe('the names of as in the Inspector (issue #558)', () => {
  it('are offered in place of the ones inside the files, and a file with several keeps its own', async () => {
    const animationFiles = [{ file: MOVES, as: 'stroll' }, { file: FIGHT, as: 'punch' }, { file: DANCE, as: 'spin' }]
    await inspectRig({ animationFiles, blends: { Move: { param: 'speed', points: [{ clip: 'punch', at: 0 }] } } })
    const named = ['idle', 'walk', 'jump', 'wave', 'punch', 'spin']
    const point = within(screen.getByRole('group', { name: 'Move points' })).getByLabelText('clip')

    expect(optionsOf(screen.getByRole('combobox', { name: 'Initial clip' }))).toEqual(['(none)', ...named, 'Move'])
    expect(optionsOf(screen.getByRole('combobox', { name: 'Add override' }))).toEqual(['add override…', ...named, 'Move'])
    expect(optionsOf(point)).toEqual(named)
  })
})

describe('naming a blend beside animation files (issue #441)', () => {
  it.each(['jump', 'wave'])('refuses %s, a clip that was read, though another file is unreadable', async (clip) => {
    const props = await inspectRig({ animationFiles: [MOVES, 'waica:dance'], blends: { Move: { param: 'speed', points: [] } } })
    const name = within(screen.getByRole('group', { name: 'Blend Move' })).getByRole('textbox', { name: 'name' })
    fireEvent.change(name, { target: { value: clip } })
    fireEvent.keyDown(name, { key: 'Enter' })

    expect(props.onPatchProps).not.toHaveBeenCalled()
    expect(name).toHaveProperty('value', 'Move')
  })
})
