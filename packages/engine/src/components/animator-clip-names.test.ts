// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { flush } from '../assets/test-helpers.js'
import type { Entity } from '../entity.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { clipsGlb, turning, type TestClip } from '../test-glb.js'
import { animatedRig, bonesOf, rigEntity, rigGame, RIG_URL, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { Model } from './model.js'

// Issue #558: an entry of `animationFiles` gives the clip of its file a name of its own.

use3dTestEnvironment()

const MOVES = '/moves.glb'
const MORE = '/more.glb'
/** The rig's own clips, in file order. */
const OWN = ['idle', 'walk', 'jump']
/** The name a library exports every file with. */
const LIBRARY_NAME = 'mixamo.com'
/** Turns the left leg, to 60° in a second. */
const TROT = turning(LIBRARY_NAME, ['leg.L'])
/** Turns the right leg, to 60° in a second. */
const GALLOP = turning(LIBRARY_NAME, ['leg.R'])
/** The x of a leg's quaternion half way to 60°. */
const HALF_WAY = match.closeTo(Math.sin(Math.PI / 12), 3)
const NAMED = [{ file: MOVES, as: 'trot' }, { file: MORE, as: 'gallop' }]

/** The served files of a rig Game: each url's clips as a glb. */
const filesOf = (clips: Readonly<Record<string, readonly TestClip[]>>) => ({
  files: Object.fromEntries(Object.entries(clips).map(([url, each]) => [url, clipsGlb(each)])),
})
const library = filesOf({ [MOVES]: [TROT], [MORE]: [GALLOP] })

/** How far each bone is turned about x: root, left leg, right leg. */
const turnsOf = (entity: Entity): number[] => bonesOf(entity).map((bone) => bone.quaternion.x)
const animatorOf = (entity: Entity | undefined): Animator => defined(defined(entity).get(Animator))

describe('two files whose clips share a name, each named by its as (issue #558)', () => {
  it('play by those names, from initialClip and play, and the name inside them is gone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, entity, animator } = await animatedRig({ animationFiles: NAMED, initialClip: 'trot', fade: 0 }, library)
    expect(animator.clipNames).toEqual([...OWN, 'trot', 'gallop'])
    step(game, 30)
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])

    animator.play('gallop')
    step(game, 30)
    expect(turnsOf(entity)).toEqual([0, 0, HALF_WAY])
    expect(warn).not.toHaveBeenCalled()
    animator.play(LIBRARY_NAME)
    expect(warn.mock.calls.map(([message]) => String(message))).toEqual([match.stringContaining(`no clip "${LIBRARY_NAME}"`)])
  })

  it('take the overrides of clips and mix in a blend by those names', async () => {
    const blends = { Mix: { param: 'speed', points: [{ clip: 'trot', at: 0 }, { clip: 'gallop', at: 1 }], smoothing: 0 } }
    const props = { animationFiles: NAMED, initialClip: 'trot', clips: { trot: { speed: 2 } }, blends }
    const { game, entity, animator } = await animatedRig(props, library)
    step(game, 15)
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])

    animator.setParam('speed', 0.25)
    animator.play('Mix')
    step(game, 30)
    expect(animator.inspectState().weights).toEqual({ trot: match.closeTo(0.75, 9), gallop: match.closeTo(0.25, 9) })
  })
})

describe('where else the name of an as counts (issue #558)', () => {
  it('in the state of a StateMachine', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const hero = rigEntity('Hero', { animationFiles: NAMED })
    const machine = { type: 'StateMachine', props: { initial: 'run', states: { run: { clip: 'gallop' } } } }
    const game = await rigGame([{ ...hero, components: [...(hero.components ?? []), machine] }], library)
    await game.assets.ready()
    step(game, 30)

    expect(animatorOf(game.find('Hero')).current).toBe('gallop')
    expect(turnsOf(defined(game.find('Hero')))[2]).toBeGreaterThan(0.2)
    expect(warn).not.toHaveBeenCalled()
  })

  it('in root motion', async () => {
    const dash: TestClip = { name: LIBRARY_NAME, seconds: 1, tracks: [{ node: 'root', path: 'translation', from: [0, 0, 0], to: [0, 0, 2] }] }
    const props = { animationFiles: [{ file: MOVES, as: 'dash' }], initialClip: 'dash', clips: { dash: { rootMotion: true } } }
    const { game, entity } = await animatedRig(props, filesOf({ [MOVES]: [dash] }))
    step(game, 15)

    expect(entity.position.toArray()).toEqual([0, 0, match.closeTo(0.5, 5)])
  })
})

describe('an as that does not rename (issue #558)', () => {
  it('warns once on a file with several clips, which keep their names', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const both = filesOf({ [MOVES]: [turning('wave', ['leg.L']), turning('kick', ['leg.R'])] })
    const { game, entity, animator } = await animatedRig({ animationFiles: [{ file: MOVES, as: 'trot' }] }, both)
    // A second build says nothing again.
    defined(entity.get(Model)).src = RIG_URL
    step(game, 1)
    await flush()

    expect(animator.clipNames).toEqual([...OWN, 'wave', 'kick'])
    expect(warn.mock.calls.map(([message]) => String(message))).toEqual([match.stringContaining(`"Rig": animation file "${MOVES}" has several clips`)])
  })

  it.each([
    ['an empty text', ''],
    ['not text', 3],
  ])('leaves the clip its own name when it is %s', async (_case, as) => {
    const { animator } = await animatedRig({ animationFiles: [{ file: MOVES, as }] }, library)

    expect(animator.clipNames).toEqual([...OWN, LIBRARY_NAME])
  })

  it('a name the Model’s clip has stays with it', async () => {
    const { game, entity, animator } = await animatedRig({ animationFiles: [{ file: MOVES, as: 'walk' }], fade: 0 }, library)
    expect(animator.clipNames).toEqual(OWN)
    animator.play('walk')
    step(game, 12)

    // The rig's own walk at 0.2 s: the legs 30° apart from upright, each the other way.
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, match.closeTo(-Math.sin(Math.PI / 12), 3)])
  })

  it('a name an earlier file took stays with it', async () => {
    const animationFiles = [{ file: MOVES, as: 'run' }, { file: MORE, as: 'run' }]
    const { game, entity, animator } = await animatedRig({ animationFiles, initialClip: 'run' }, library)
    step(game, 30)

    expect(animator.clipNames).toEqual([...OWN, 'run'])
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
  })
})

describe('the as of each character (issue #558)', () => {
  it('names the clip of one file differently on two, and leaves the shared clip as it is', async () => {
    const named = (as: string) => ({ animationFiles: [{ file: MOVES, as }], initialClip: as })
    const game = await rigGame([rigEntity('A', named('trot')), rigEntity('B', named('gallop'))], library)
    await game.assets.ready()
    step(game, 30)

    expect(animatorOf(game.find('A')).clipNames).toEqual([...OWN, 'trot'])
    expect(animatorOf(game.find('B')).clipNames).toEqual([...OWN, 'gallop'])
    for (const name of ['A', 'B']) expect(turnsOf(defined(game.find(name)))).toEqual([0, HALF_WAY, 0])
    const shared = game.assets.clips(MOVES)
    await shared.settled
    expect(shared.animations.map((clip) => clip.name)).toEqual([LIBRARY_NAME])
  })

  it('builds again when only it changes on a live Animator', async () => {
    const { game, entity, animator } = await animatedRig({ animationFiles: [{ file: MOVES, as: 'trot' }] }, library)
    animator.animationFiles = [{ file: MOVES, as: 'gallop' }]
    step(game, 1)
    await flush()
    expect(animator.clipNames).toEqual([...OWN, 'gallop'])

    animator.play('gallop')
    step(game, 40)
    expect(turnsOf(entity)[1]).toBeGreaterThan(0.2)
  })

  it('does not build again when code writes an equal list again', async () => {
    const listed = () => [{ file: MOVES, as: 'trot' }]
    const { game, entity, animator } = await animatedRig({ animationFiles: listed(), initialClip: 'trot' }, library)
    for (let frame = 0; frame < 30; frame += 1) {
      animator.animationFiles = listed()
      step(game, 1)
    }

    expect(animator.clipsPending).toBe(false)
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
  })
})
