// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { flush } from '../assets/test-helpers.js'
import type { Entity } from '../entity.js'
import { StateMachine } from '../state/state-machine.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { clipsGlb, turning, TURNED, UPRIGHT, type TestClip } from '../test-glb.js'
import { animatedRig, bonesOf, heldFiles, rigEntity, rigGame, RIG_URL, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { Model } from './model.js'

// Issue #449: from a change of `animationFiles` on a live Animator to its files
// loading, the pose holds and the last clip asked for is remembered.

use3dTestEnvironment()

const MOVES = '/moves.glb'
const MORE = '/more.glb'
/** The rig's files with one that turns the left leg, `wave`, and the right one, `kick`. */
const files = { [MOVES]: clipsGlb([turning('wave', ['leg.L']), turning('kick', ['leg.R'])]) }

/** Starts with the left leg turned 60° and lowers it. */
const LOWER: TestClip = { name: 'lower', seconds: 1, tracks: [{ node: 'leg.L', path: 'rotation', from: TURNED, to: UPRIGHT }] }

/** How far each bone is turned about x: root, left leg, right leg. */
const turnsOf = (entity: Entity): number[] => bonesOf(entity).map((bone) => bone.quaternion.x)

describe('a play while the files of a changed list load (issue #449)', () => {
  it('is the last one asked for, before the next step too', async () => {
    const { game, animator } = await animatedRig({ initialClip: 'walk' }, { files })
    step(game, 5)
    animator.animationFiles = [MOVES]
    animator.play('wave')
    animator.play('kick')
    step(game, 1)
    await game.assets.ready()

    expect(animator.current).toBe('kick')
  })

  it('is the clip of a state entered in the step the list changes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const machine = { type: 'StateMachine', props: { initial: 'idle', states: { idle: {}, greet: { clip: 'wave' } } } }
    const game = await rigGame([{ name: 'Hero', components: [...(rigEntity('Hero').components ?? []), machine] }], { files })
    await game.assets.ready()
    step(game, 2)
    const hero = defined(game.find('Hero'))
    const animator = defined(hero.get(Animator))
    animator.animationFiles = [MOVES]
    defined(hero.get(StateMachine)).goto('greet')
    await game.assets.ready()

    expect(animator.current).toBe('wave')
    expect(warn).not.toHaveBeenCalled()
  })

  it('survives a new Model', async () => {
    const held = heldFiles(files)
    const { game, entity, animator } = await animatedRig({ initialClip: 'walk' }, held)
    step(game, 5)
    animator.animationFiles = [MOVES]
    animator.play('wave')
    defined(entity.get(Model)).src = RIG_URL
    step(game, 1)
    await held.settle(game, MOVES)
    await flush()

    expect(animator.current).toBe('wave')
  })
})

describe('a finished one-shot while the files of a changed list load (issue #449)', () => {
  it('does not count as the same clip asked for again, which plays from its start', async () => {
    const held = heldFiles(files)
    const { game, animator } = await animatedRig({ initialClip: 'jump', clips: { jump: { loop: false } } }, held)
    step(game, 40)
    expect(animator.clipFinished).toBe(true)
    animator.animationFiles = [MOVES]
    animator.play('jump')

    expect([animator.clipFinished, animator.clipProgress, animator.clipsPending]).toEqual([false, 0, true])
    await held.settle(game, MOVES)
    await flush()
    step(game, 2)
    expect([animator.clipFinished, animator.current, animator.clipsPending]).toEqual([false, 'jump', false])
  })
})

describe('the pose while the files of a changed list load (issue #449)', () => {
  it('holds exactly, then goes straight to the new clip’s with no frame at rest', async () => {
    const held = heldFiles({ [MOVES]: clipsGlb([LOWER]) })
    const { game, entity, animator } = await animatedRig({ initialClip: 'walk' }, held)
    step(game, 12)
    const pose = turnsOf(entity)
    animator.animationFiles = [MOVES]
    animator.play('lower')
    step(game, 10)
    expect(turnsOf(entity)).toEqual(pose)
    expect(animator.inspectState()).toMatchObject({ loaded: false, playing: false })

    await held.settle(game, MOVES)
    await flush()
    expect(turnsOf(entity)).toEqual([0, match.closeTo(0.5, 6), 0])
    expect(animator.inspectState()).toMatchObject({ loaded: true, playing: true, current: 'lower' })
  })

  it('holds too when the list changes again and the replaced file arrives before the next step', async () => {
    const held = heldFiles({ [MOVES]: clipsGlb([LOWER]) })
    const { game, entity, animator } = await animatedRig({ initialClip: 'walk' }, { files: { ...held.files, [MORE]: clipsGlb([turning('kick', ['leg.R'])]) } })
    step(game, 12)
    const pose = turnsOf(entity)
    animator.animationFiles = [MOVES]
    step(game, 1)
    animator.animationFiles = [MORE]
    await held.settle(game, MOVES)
    await flush()
    expect(turnsOf(entity)).toEqual(pose)

    step(game, 1)
    await game.assets.ready()
    expect(animator.inspectState()).toMatchObject({ loaded: true, playing: true, current: 'walk' })
    expect(animator.clipNames).toEqual(['idle', 'walk', 'jump', 'kick'])
  })
})

describe('the entity while the files of a changed list load (issue #449)', () => {
  it('is not moved by the root motion of the held clip', async () => {
    const held = heldFiles(files)
    const dash = new THREE.AnimationClip('dash', 1, [new THREE.VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 0, 2])])
    const { game, entity, animator } = await animatedRig({ initialClip: 'dash', clips: { dash: { rootMotion: true } } }, { files: held.files, clips: [dash] })
    step(game, 15)
    const reached = entity.position.toArray()
    expect(reached[2]).toBeCloseTo(0.5, 5)
    animator.animationFiles = [MOVES]
    step(game, 10)

    expect(entity.position.toArray()).toEqual(reached)
    expect(animator.inspectState().rootMotion).toEqual({ x: 0, z: 0 })
    await held.settle(game, MOVES)
    await flush()
    step(game, 15)
    expect(entity.position.z).toBeCloseTo(1, 5)
  })
})

describe('the clip while the files of a changed list load (issue #449)', () => {
  it('is none, so a script that plays another only when it is not the current one gets it', async () => {
    const { game, animator } = await animatedRig({ initialClip: 'idle' }, { files })
    step(game, 5)
    animator.animationFiles = [MOVES]
    step(game, 1)
    expect(animator.inspectState()).toMatchObject({ current: null, loaded: false })
    animator.play('walk')
    if (animator.current !== 'idle') animator.play('idle')
    await game.assets.ready()

    expect(animator.current).toBe('idle')
  })

  it('goes on once they load when the last one asked for is nowhere', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, animator } = await animatedRig({ initialClip: 'walk' }, { files })
    step(game, 5)
    animator.animationFiles = [MOVES]
    animator.play('swim')
    await game.assets.ready()

    expect(animator.inspectState()).toMatchObject({ current: 'walk', playing: true })
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('no clip "swim"'))
  })
})

describe('an edit-mode stage while the files of a changed list load (issue #449)', () => {
  /** The rig previewing `walk` in edit mode as its list changes, with its pose before the preview. */
  async function changedInPreview() {
    const held = heldFiles({ [MOVES]: clipsGlb([LOWER]) })
    const rig = await animatedRig({}, held)
    rig.game.simulate = false
    const rest = turnsOf(rig.entity)
    rig.animator.play('walk')
    for (let frame = 0; frame < 12; frame += 1) rig.animator.previewStep(1 / 60)
    rig.animator.animationFiles = [MOVES]
    rig.animator.previewStep(0)
    return { ...rig, rest, settle: () => held.settle(rig.game, MOVES).then(flush) }
  }

  it('shows the rest once they load, as a freshly built one does', async () => {
    const { entity, animator, rest, settle } = await changedInPreview()
    animator.play('lower')
    await settle()

    expect(animator.current).toBe('lower')
    expect(turnsOf(entity)).toEqual(rest)
  })

  it('forgets a preview that ends meanwhile', async () => {
    const { animator, settle } = await changedInPreview()
    animator.setParam('speed', 2)
    animator.previewReset()
    await settle()

    expect(animator.inspectState()).toMatchObject({ loaded: true, current: null, params: {} })
  })
})

const LONG = new THREE.AnimationClip('long', 2, [new THREE.QuaternionKeyframeTrack('legL.quaternion', [0, 2], [0, 0, 0, 1, 0.5, 0, 0, 0.8660254037844386])])

/** `long` held at 0.3 s, over a list that can change to files held back. */
async function holdingLong() {
  const held = heldFiles(files)
  const rig = await animatedRig({ initialClip: 'long' }, { files: held.files, clips: [LONG] })
  rig.animator.setClipTime(0.3)
  step(rig.game, 2)
  return { ...rig, held }
}

/** Steps, lets the file of a changed list arrive, and steps again. */
async function arrive({ game, held }: Awaited<ReturnType<typeof holdingLong>>): Promise<void> {
  step(game, 1)
  await held.settle(game, MOVES)
  await flush()
  step(game, 1)
}

describe('a held clip over changes of the list (issue #562)', () => {
  it('stays held at the same second once the files load', async () => {
    const rig = await holdingLong()
    rig.animator.animationFiles = [MOVES]
    await arrive(rig)

    expect(rig.animator.inspectState()).toMatchObject({ current: 'long', time: 0.3, playing: false })
  })

  it('takes nothing from the old clip on a second change once the game asked for a second', async () => {
    const rig = await holdingLong()
    rig.animator.animationFiles = [MOVES]
    rig.animator.setClipTime(0.8)
    rig.animator.animationFiles = []
    await arrive(rig)

    expect(rig.animator.inspectState()).toMatchObject({ current: 'long', time: 0.8, playing: false })
  })

  it('takes nothing from the old clip on a second change once the game asked for another', async () => {
    const rig = await holdingLong()
    rig.animator.animationFiles = [MOVES]
    rig.animator.play('walk')
    rig.animator.animationFiles = []
    await arrive(rig)

    expect(rig.animator.inspectState()).toMatchObject({ current: 'walk', playing: true })
    expect(rig.animator.inspectState().time).toBeLessThan(0.1)
  })
})

it('expects no clips once its entity is destroyed (issue #449)', async () => {
  const { game, entity, animator } = await animatedRig({ animationFiles: [MOVES] }, { files })
  entity.destroy()
  step(game, 1)

  expect(animator.clipsPending).toBe(false)
})
