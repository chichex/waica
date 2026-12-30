// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { GltfModelBackend } from '../assets/model-backend.js'
import { flush } from '../assets/test-helpers.js'
import type { Entity } from '../entity.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { clipsGlb, turning, type TestClip } from '../test-glb.js'
import { animatedRig, bonesOf, heldFiles, rigEntity, rigGame, RIG_URL, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { Model } from './model.js'

// Issue #441: an Animator plays the clips of other glbs made for the same skeleton.

use3dTestEnvironment()

const MOVES = '/moves.glb'
const MORE = '/more.glb'
/** The rig's own clips, in file order. */
const OWN = ['idle', 'walk', 'jump']
/** Turns the left leg, to 60° in a second. */
const WAVE = turning('wave', ['leg.L'])
/** Turns the right leg, to 60° in a second. */
const KICK = turning('kick', ['leg.R'])
/** The x of a leg's quaternion half way into WAVE or KICK: a 30° turn. */
const HALF_WAY = match.closeTo(Math.sin(Math.PI / 12), 3)

/** The served files of a rig Game: each url's clips as a glb. */
const filesOf = (clips: Readonly<Record<string, readonly TestClip[]>>) => ({
  files: Object.fromEntries(Object.entries(clips).map(([url, each]) => [url, clipsGlb(each)])),
})

/** How far each bone is turned about x: root, left leg, right leg. */
const turnsOf = (entity: Entity): number[] => bonesOf(entity).map((bone) => bone.quaternion.x)

const animatorOf = (entity: Entity | undefined): Animator => defined(defined(entity).get(Animator))

describe('an Animator plays the clips of its animation files (issue #441)', () => {
  it('moves the model’s bones with a file’s clip as its initial clip, listed after the model’s own', async () => {
    const { game, entity, animator } = await animatedRig({ animationFiles: [MOVES], initialClip: 'wave' }, filesOf({ [MOVES]: [WAVE] }))
    step(game, 30)

    expect(animator.clipNames).toEqual([...OWN, 'wave'])
    expect(animator.inspectState()).toMatchObject({ loaded: true, current: 'wave', playing: true })
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
  })

  it('applies a clip override to it', async () => {
    const props = { animationFiles: [MOVES], initialClip: 'wave', clips: { wave: { loop: false, speed: 2 } } }
    const { game, entity, animator } = await animatedRig(props, filesOf({ [MOVES]: [WAVE] }))
    step(game, 31)

    expect(animator.clipFinished).toBe(true)
    expect(turnsOf(entity)).toEqual([0, match.closeTo(0.5, 5), 0])
  })

  it('plays it from a StateMachine’s state', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const hero = rigEntity('Hero', { animationFiles: [MOVES] })
    const machine = { type: 'StateMachine', props: { initial: 'greet', states: { greet: { clip: 'wave' } } } }
    const game = await rigGame([{ ...hero, components: [...(hero.components ?? []), machine] }], filesOf({ [MOVES]: [WAVE] }))
    await game.assets.ready()
    step(game, 30)

    expect(animatorOf(game.find('Hero')).current).toBe('wave')
    expect(turnsOf(defined(game.find('Hero')))[1]).toBeGreaterThan(0.2)
    expect(warn).not.toHaveBeenCalled()
  })

  it('lists only the model’s clips with an empty list', async () => {
    const { animator } = await animatedRig({ animationFiles: [] })

    expect(animator.clipNames).toEqual(OWN)
  })
})

describe('loading the animation files (issue #441)', () => {
  it('loads one file once for two characters that share it', async () => {
    const load = vi.spyOn(GltfModelBackend.prototype, 'load')
    const wave = { animationFiles: [MOVES], initialClip: 'wave' }
    const game = await rigGame([rigEntity('A', wave), rigEntity('B', wave)], filesOf({ [MOVES]: [WAVE] }))
    await game.assets.ready()
    step(game, 30)

    expect(load.mock.calls.map(([url]) => url).sort()).toEqual([MOVES, RIG_URL])
    for (const name of ['A', 'B']) expect(turnsOf(defined(game.find(name)))).toEqual([0, HALF_WAY, 0])
  })

  it('asks for the url the scene’s registry gives for a waica: uri', async () => {
    const load = vi.spyOn(GltfModelBackend.prototype, 'load')
    const { animator } = await animatedRig({ animationFiles: ['waica:moves.glb'], initialClip: 'wave' }, filesOf({ [MOVES]: [WAVE] }))

    expect(load.mock.calls.map(([url]) => url)).toContain('/assets/moves.glb')
    expect(animator.current).toBe('wave')
  })

  it('reports a file that fails as a model that fails is, and plays the model’s clips and the other files’', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { game, entity, animator } = await animatedRig({ animationFiles: ['/gone.glb', MOVES], initialClip: 'wave' }, filesOf({ [MOVES]: [WAVE] }))
    step(game, 30)

    expect(warn.mock.calls.map(([message]) => String(message))).toEqual(['[waica] assets: failed to load "/gone.glb"'])
    expect(error).not.toHaveBeenCalled()
    expect(animator.clipNames).toEqual([...OWN, 'wave'])
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
  })

  it('ignores what is not a file in the list, or a value that is not a list, warning once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mixed = await animatedRig({ animationFiles: ['', 3, MOVES] }, filesOf({ [MOVES]: [WAVE] }))
    const word = await animatedRig({ animationFiles: MOVES }, filesOf({ [MOVES]: [WAVE] }))
    step(mixed.game, 3)
    step(word.game, 3)

    expect(mixed.animator.clipNames).toEqual([...OWN, 'wave'])
    expect(word.animator.clipNames).toEqual(OWN)
    expect(warn.mock.calls.filter(([message]) => String(message).includes('animationFiles must be a list of model files'))).toHaveLength(2)
  })
})

describe('which clip answers to a name (issue #441)', () => {
  const clash = filesOf({ [MOVES]: [turning('walk', ['leg.L']), WAVE], [MORE]: [turning('wave', ['leg.R']), KICK] })

  it('is the model’s own, then the first file’s in list order', async () => {
    const { game, entity, animator } = await animatedRig({ animationFiles: [MOVES, MORE], fade: 0 }, clash)
    expect(animator.clipNames).toEqual([...OWN, 'wave', 'kick'])

    animator.play('walk')
    step(game, 12)
    // The rig's own walk at 0.2 s: the legs 30° apart from upright, each the other way.
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, match.closeTo(-Math.sin(Math.PI / 12), 3)])
    animator.play('wave')
    step(game, 30)
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
  })

  it('follows the order of the list', async () => {
    const { game, entity } = await animatedRig({ animationFiles: [MORE, MOVES], initialClip: 'wave' }, clash)
    step(game, 30)

    expect(turnsOf(entity)).toEqual([0, 0, HALF_WAY])
  })
})

describe('an animation file for another skeleton (issue #441)', () => {
  it('plays a clip on the bones the model has, in silence about the ones it lacks', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, entity } = await animatedRig({ animationFiles: [MOVES], initialClip: 'wag' }, filesOf({ [MOVES]: [turning('wag', ['leg.L', 'tail'])] }))
    step(game, 30)

    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([
    ['whose clips move none of the model’s bones', [turning('flap', ['wing.L'])]],
    ['with no clip', []],
  ])('reports a file %s once and adds none of its clips', async (_case, clips) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { game, entity, animator } = await animatedRig({ animationFiles: [MOVES, MORE] }, filesOf({ [MOVES]: clips, [MORE]: [WAVE] }))
    expect(animator.clipNames).toEqual([...OWN, 'wave'])

    // A second build says nothing again.
    defined(entity.get(Model)).src = RIG_URL
    step(game, 1)
    await flush()
    expect(animator.clipNames).toEqual([...OWN, 'wave'])
    expect(error.mock.calls.map(([message]) => String(message))).toEqual([match.stringContaining(`"Rig": animation file "${MOVES}" has no clip that moves a node of the Model`)])
  })
})

describe('mixing the clips of several files (issue #441)', () => {
  it('blends the clips of two files by the parameter', async () => {
    const mix = { param: 'speed', points: [{ clip: 'wave', at: 0 }, { clip: 'kick', at: 1 }], smoothing: 0 }
    const { game, entity, animator } = await animatedRig({ animationFiles: [MOVES, MORE], blends: { Mix: mix } }, filesOf({ [MOVES]: [WAVE], [MORE]: [KICK] }))
    animator.setParam('speed', 0.25)
    animator.play('Mix')
    step(game, 30)

    expect(animator.inspectState().weights).toEqual({ wave: match.closeTo(0.75, 9), kick: match.closeTo(0.25, 9) })
    const [, left, right] = turnsOf(entity)
    expect(defined(left)).toBeGreaterThan(defined(right))
    expect(defined(right)).toBeGreaterThan(0.01)
  })

  it('fades from one of the model’s clips into a file’s', async () => {
    const { game, animator } = await animatedRig({ animationFiles: [MOVES], initialClip: 'walk', fade: 0.15 }, filesOf({ [MOVES]: [WAVE] }))
    step(game, 10)
    animator.play('wave')
    step(game, 3)

    expect(animator.inspectState().weights).toEqual({ walk: match.closeTo(2 / 3, 9), wave: match.closeTo(1 / 3, 9) })
  })

  it('moves the entity by a file’s clip with rootMotion', async () => {
    const dash: TestClip = { name: 'dash', seconds: 1, tracks: [{ node: 'root', path: 'translation', from: [0, 0, 0], to: [0, 0, 2] }] }
    const { game, entity } = await animatedRig({ animationFiles: [MOVES], initialClip: 'dash', clips: { dash: { rootMotion: true } } }, filesOf({ [MOVES]: [dash] }))
    step(game, 15)

    expect(entity.position.toArray()).toEqual([0, 0, match.closeTo(0.5, 5)])
    expect(defined(bonesOf(entity)[0]).position.z).toBe(0)
  })
})

describe('changing animationFiles on a live Animator (issue #441)', () => {
  it('builds again with the new clips and takes up the clip that was playing', async () => {
    const { game, entity, animator } = await animatedRig({ initialClip: 'walk' }, filesOf({ [MOVES]: [WAVE] }))
    step(game, 5)
    animator.animationFiles = [MOVES]
    step(game, 1)
    await game.assets.ready()

    expect(animator.clipNames).toEqual([...OWN, 'wave'])
    expect(animator.current).toBe('walk')
    animator.play('wave')
    step(game, 40)
    expect(turnsOf(entity)[1]).toBeGreaterThan(0.2)
  })

  it.each([
    ['last', [MORE, MOVES]],
    // Nothing is built yet when it settles: only being the old request keeps it out.
    ['first', [MOVES, MORE]],
  ])('builds only the last of two changes over the same Model when the replaced file arrives %s', async (_case, order) => {
    const { files, settle } = heldFiles({ [MOVES]: clipsGlb([WAVE]), [MORE]: clipsGlb([KICK]) })
    const { game, animator } = await animatedRig({}, { files })
    animator.animationFiles = [MOVES]
    step(game, 1)
    animator.animationFiles = [MORE]
    step(game, 1)
    for (const url of order) {
      await settle(game, url)
      await flush()
      expect(animator.clipNames).not.toContain('wave')
    }

    expect(animator.clipNames).toEqual([...OWN, 'kick'])
  })
})
