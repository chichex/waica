// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import type { Game } from '../game.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { animatorOf, bodies, EVERY_BONE, LIBRARY_URL, MOVES_URL, near, poseOf, rebuildModel, TORSO } from '../test-layered-body.js'
import { bonesOf, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import type { AnimatorLayerState } from './animator-state.js'

// Issue #465, ADR 0073: an Animator's layer that adds its clip to the pose
// below. In every Game here `Hero` has the layer, `Below` is its twin without
// it, and the layer adds the turn from the pose of `Start`, which holds the
// reference, to the one of `Clip`, which plays the clip on its whole body.

use3dTestEnvironment()

/** Twelve steps of 1/60 s: halves and quarters fall on whole steps. */
const FADE = 0.2
const FADE_STEPS = 12
const WALKING = { initialClip: 'walk', fade: FADE }
/** How far `block` is from `stand`, two clips that hold a pose: the same turn on every step. */
const GUARD = { mode: 'additive', clip: 'block', reference: 'stand' }
const GUARD_POSES = { Start: { initialClip: 'stand' }, Clip: { initialClip: 'block' } }
/** `run`, and the pose it starts in. */
const RUN_POSES = { Start: { initialClip: 'run', clips: { run: { speed: 0 } } }, Clip: { initialClip: 'run' } }

const quaternion = (values: readonly number[] | undefined): THREE.Quaternion => new THREE.Quaternion().fromArray(defined(values))

/** The pose of `below` with `share` of the turn between the poses of two other entities added to each bone. */
function added(below: readonly number[][], [from, to]: readonly [number[][], number[][]], share: number): number[][] {
  return below.map((bone, index) => {
    const turn = quaternion(from[index]).invert().multiply(quaternion(to[index]))
    return quaternion(bone).multiply(new THREE.Quaternion().slerp(turn, share)).toArray()
  })
}

/** Checks that the hero's bones are where the pose below puts them, plus `share` of what the clip adds. */
function expectAdded(game: Game, share: number, bones: readonly string[] = EVERY_BONE): void {
  const turn = [poseOf(game, 'Start', bones), poseOf(game, 'Clip', bones)] as const
  expect(poseOf(game, 'Hero', bones)).toEqual(near(added(poseOf(game, 'Below', bones), turn, share)))
}

const hitOf = (game: Game): AnimatorLayerState => defined(defined(animatorOf(game, 'Hero').inspectState().layers).hit)

describe('what an additive layer adds (issue #465)', () => {
  it.each([
    ['on the whole body, from the first frame of its clip', {}, EVERY_BONE],
    ['on the whole body, from the first frame of the clip it names', { reference: 'walk' }, EVERY_BONE],
    ['on its bones and what hangs from them alone', { bones: ['spine.01'] }, TORSO],
  ])('is how far its clip goes %s', async (_case, layer, moved) => {
    const reference = 'reference' in layer ? layer.reference : 'run'
    const Start = { initialClip: reference, clips: { [reference]: { speed: 0 } } }
    const game = await bodies({ Hero: { ...WALKING, layers: { hit: { mode: 'additive', clip: 'run', ...layer } } }, Below: WALKING, ...RUN_POSES, Start })
    step(game, 10)

    expectAdded(game, 1, moved)
    expect(poseOf(game, 'Hero', moved)).not.toEqual(near(poseOf(game, 'Below', moved)))
    const still = EVERY_BONE.filter((bone) => !moved.includes(bone))
    expect(poseOf(game, 'Hero', still)).toEqual(poseOf(game, 'Below', still))
  })

  it('is nothing at weight 0, bit for bit, and otherwise its weight’s share, never less than none nor more than all', async () => {
    const game = await bodies({ Hero: { ...WALKING, layers: { hit: GUARD } }, Below: WALKING, ...GUARD_POSES })
    for (const [weight, share] of [[0, 0], [0.5, 0.5], [1, 1], [3, 1], [0.25, 0.25], [-2, 0]] as const) {
      animatorOf(game, 'Hero').setLayerWeight('hit', weight)
      step(game, 3)
      expectAdded(game, share)
      expect(hitOf(game)).toEqual({ current: 'block', weights: { block: 1 }, mode: 'additive', weight: share })
      if (share === 0) expect(poseOf(game, 'Hero', EVERY_BONE)).toEqual(poseOf(game, 'Below', EVERY_BONE))
    }
  })

  it.each([
    ['made for the same skeleton', 'salute', MOVES_URL],
    ['converted by a bone map', 'raise', { file: LIBRARY_URL, boneMap: 'library' }],
  ])('comes from a clip %s too, measured from one of the Model', async (_case, clip, file) => {
    const animationFiles = [file]
    const game = await bodies({ Hero: { ...WALKING, animationFiles, layers: { hit: { ...GUARD, clip } } }, Below: WALKING, Start: GUARD_POSES.Start, Clip: { animationFiles, initialClip: clip } })
    step(game, 10)

    expectAdded(game, 1)
  })
})

describe('the fades of an additive layer (issue #465)', () => {
  it('are multiplied by its weight, in and out, and leave exactly the pose below', async () => {
    const game = await bodies({ Hero: { ...WALKING, layers: { hit: { ...GUARD, clip: undefined } } }, Below: WALKING, ...GUARD_POSES })
    const hero = animatorOf(game, 'Hero')
    hero.setLayerWeight('hit', 0.5)
    hero.playLayer('hit', 'block')
    step(game, 6)
    expectAdded(game, 0.25)
    expect(hitOf(game)).toEqual({ current: 'block', weights: { block: match.closeTo(0.5, 9) }, mode: 'additive', weight: 0.5 })
    step(game, 6)
    expectAdded(game, 0.5)
    hero.stopLayer('hit')
    step(game, 3)
    expectAdded(game, 0.375)
    step(game, 9)

    expect(poseOf(game, 'Hero', EVERY_BONE)).toEqual(poseOf(game, 'Below', EVERY_BONE))
    expect(hitOf(game)).toEqual({ current: null, weights: {}, mode: 'additive', weight: 0.5 })
  })

  it('go from what one clip adds to what the next one does', async () => {
    const game = await bodies({ Hero: { ...WALKING, layers: { hit: { ...GUARD, clip: 'wave' } } }, Below: WALKING, ...GUARD_POSES, Waver: { initialClip: 'wave' } })
    step(game, 1)
    animatorOf(game, 'Hero').playLayer('hit', 'block')
    step(game, 3)

    const [below, start, block, wave] = ['Below', 'Start', 'Clip', 'Waver'].map((name) => poseOf(game, name, ['arm.l']))
    const blocking = added(defined(below), [defined(start), defined(block)], 0.25)
    expect(poseOf(game, 'Hero', ['arm.l'])).toEqual(near(added(blocking, [defined(start), defined(wave)], 0.75)))
  })

  it('end a one-shot on the pose below, and layerFinished tells it', async () => {
    const base = { initialClip: 'walk', fade: 0.1, clips: { strike: { loop: false } } }
    const game = await bodies({ Hero: { ...base, layers: { hit: { mode: 'additive' } } }, Below: base })
    const hero = animatorOf(game, 'Hero')
    hero.playLayer('hit', 'strike')
    // 0.25 s are 15 steps.
    step(game, 14)
    expect(hero.layerFinished('hit')).toBe(false)
    expect(poseOf(game, 'Hero', EVERY_BONE)).not.toEqual(near(poseOf(game, 'Below', EVERY_BONE)))
    step(game, 8)

    expect(hero.layerFinished('hit')).toBe(true)
    expect(poseOf(game, 'Hero', EVERY_BONE)).toEqual(poseOf(game, 'Below', EVERY_BONE))
  })
})

describe('an additive layer over what is declared before it (issue #465)', () => {
  it.each([
    ['a blend', { initialClip: 'Mix', blends: { Mix: { param: 'speed', smoothing: 0, points: [{ clip: 'walk', at: 0 }, { clip: 'fall', at: 1 }] } } }],
    ['a layer that replaces, half way into its clip', { ...WALKING, layers: { arm: { bones: ['arm.l'] } } }],
    ['another additive one', { ...WALKING, layers: { arm: { ...GUARD, bones: ['arm.l'] } } }],
  ])('adds to %s', async (_case, below) => {
    const layers = { ...('layers' in below ? below.layers : {}), hit: { mode: 'additive', clip: 'run' } }
    const game = await bodies({ Hero: { ...below, layers }, Below: below, Plain: WALKING, ...RUN_POSES })
    for (const name of ['Hero', 'Below']) {
      animatorOf(game, name).setParam('speed', 0.5)
      if ('layers' in below) animatorOf(game, name).playLayer('arm', 'block')
    }
    step(game, FADE_STEPS / 2)

    expectAdded(game, 1)
    expect(poseOf(game, 'Below', ['arm.l'])).not.toEqual(near(poseOf(game, 'Plain', ['arm.l'])))
  })
})

describe('an additive layer under others that replace (issue #465)', () => {
  it('adds on the bones of each what that one leaves to the pose below, and all of it on the rest', async () => {
    const replacing = { arm: { bones: ['arm.l'] }, leg: { bones: ['leg.l'] } }
    const game = await bodies({ Hero: { ...WALKING, layers: { hit: GUARD, ...replacing } }, Below: { ...WALKING, layers: replacing }, ...GUARD_POSES })
    const play = (layer: string): void => {
      for (const name of ['Hero', 'Below']) animatorOf(game, name).playLayer(layer, 'fall')
    }
    play('arm')
    step(game, 6)
    play('leg')
    step(game, 3)
    expectAdded(game, 0.25, ['arm.l', 'hand.l'])
    expectAdded(game, 0.75, ['leg.l'])
    expectAdded(game, 1, ['hips', 'spine.01'])
    step(game, FADE_STEPS)

    const covered = ['arm.l', 'hand.l', 'leg.l']
    expect(poseOf(game, 'Hero', covered)).toEqual(poseOf(game, 'Below', covered))
    expectAdded(game, 1, ['hips', 'spine.01'])
  })
})

describe('the reference and the root of an additive layer (issue #465)', () => {
  it('is the first frame of its own clip, with one warning, when no file has the clip it names', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await bodies({ Hero: { ...WALKING, layers: { hit: { mode: 'additive', clip: 'run', reference: 'nope' } } }, Below: WALKING, ...RUN_POSES })
    step(game, 10)
    expectAdded(game, 1)
    await rebuildModel(game, 'Hero')

    expect(warn.mock.calls).toEqual([['[waica] "Hero": layer "hit": no clip "nope" to be its reference; its clips add their difference from their own first frame']])
  })

  it('moves the hips from where they are, and never the entity by root motion', async () => {
    const layers = { hit: { mode: 'additive', clip: 'dash' } }
    const game = await bodies({ Hero: { initialClip: 'stand', clips: { dash: { rootMotion: true } }, layers }, InPlace: { initialClip: 'stand', layers } })
    step(game, 30)

    // Half of the dash: 1 of its 2 ahead, on hips that rest 1 up.
    const hips = (name: string): number[] => defined(bonesOf(defined(game.find(name)))[0]).position.toArray()
    expect([hips('InPlace'), hips('Hero')]).toEqual(near([[0, 1, 1], [0, 1, 0]]))
    expect(defined(game.find('Hero')).position.toArray()).toEqual([0, 0, 0])
    expect(animatorOf(game, 'Hero').inspectState().rootMotion).toEqual({ x: 0, z: 0 })
  })
})
