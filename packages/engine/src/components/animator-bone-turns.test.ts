// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { flush } from '../assets/test-helpers.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { clipsGlb, turning } from '../test-glb.js'
import { animatorOf, bodies, EVERY_BONE, poseOf } from '../test-layered-body.js'
import { animatedRig, heldFiles, quaternionOf, rigEntity, rigGame, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import type { Animator } from './animator.js'
import { about, boneOf, expectAsTwin, expectTurned, pair, TURN, turnOf, type Turn } from './test-bone-turns.js'

// Issue #566, ADR 0095: a game turns a bone over what the clips do. What goes
// on through changes of the mixer is in animator-bone-turns-changes.test.ts.

use3dTestEnvironment()

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const warnings = (warn: { mock: { calls: unknown[][] } }, text: string): number =>
  warn.mock.calls.filter(([message]) => String(message).includes(text)).length

const STILL = [
  { pose: 'a clip that the game holds', props: { initialClip: 'walk' }, bone: 'arml', hold: (animator: Animator) => animator.setClipTime(0.4) },
  { pose: 'a one-shot that ended', props: { initialClip: 'strike', clips: { strike: { loop: false } } }, bone: 'arml', hold: () => {} },
  { pose: 'a bone that the clip has no track for', props: { initialClip: 'wave' }, bone: 'hips', hold: () => {} },
]

describe('a turn over a pose that the clips do not write again', () => {
  it.each(STILL)('is the same after a hundred steps as after one: $pose', async ({ props, bone, hold }) => {
    const game = await pair(props)
    hold(animatorOf(game, 'Hero'))
    hold(animatorOf(game, 'Twin'))
    step(game, 20)

    animatorOf(game, 'Hero').setBoneTurn(bone, TURN)
    step(game, 1)
    const once = poseOf(game, 'Hero', EVERY_BONE)
    step(game, 99)

    expect(poseOf(game, 'Hero', EVERY_BONE)).toEqual(once)
    expectTurned(game, bone, TURN)
  })
})

describe('the frame of a turn', () => {
  it.each<Turn>([[0, Math.PI / 2, 0], [0.4, 0, 0], [0.2, -0.3, 0.5]])('is the character’s, under a turned parent and in a turned entity: %d %d %d', async (...turn) => {
    const game = await pair({ initialClip: 'stand' })
    defined(game.find('Hero')).node.rotation.y = 1.1

    animatorOf(game, 'Hero').setBoneTurn('arml', turn)
    step(game, 3)

    expectTurned(game, 'arml', turn)
    // What hangs from the bone goes with it.
    expectTurned(game, 'handl', turn)
  })

  it('shows in what hangs from the bone and in the snapshot in that same step, by the bone’s glTF name', async () => {
    const charm = { name: 'Charm', parent: 'Rig', bone: 'leg.L', position: [0, -0.5, 0] as Turn }
    const game = await rigGame([rigEntity('Rig'), charm])
    await game.assets.ready()
    const animator = animatorOf(game, 'Rig')
    step(game, 1)
    const hung = defined(game.find('Charm'))
    const [pose, at] = [animator.inspectState().poseHash, hung.position.clone()]

    animator.setBoneTurn('leg.L', [0, 0, Math.PI / 2])
    step(game, 1)

    expect(animator.inspectState().poseHash).not.toBe(pose)
    expect(hung.position.clone().sub(at).toArray()).toEqual([match.closeTo(0.5, 5), match.closeTo(0.5, 5), match.closeTo(0, 5)])
  })
})

describe('a turn taken out', () => {
  it.each([
    ['a bone that the clip moves', 'walk', 'arml'],
    ['a bone that the clip has no track for', 'wave', 'hips'],
  ])('leaves the pose of the clips bit for bit: %s', async (_case, initialClip, bone) => {
    const game = await pair({ initialClip })
    animatorOf(game, 'Hero').setBoneTurn(bone, TURN)
    step(game, 10)
    expect(poseOf(game, 'Hero', EVERY_BONE)).not.toEqual(poseOf(game, 'Twin', EVERY_BONE))

    animatorOf(game, 'Hero').setBoneTurn(bone, null)
    for (let count = 0; count < 10; count += 1) {
      step(game, 1)
      expectAsTwin(game)
    }
  })
})

describe('two bones of one chain', () => {
  it('turn from the parent to the child, whatever the order they were given in', async () => {
    const game = await bodies({ Hero: { initialClip: 'stand' }, Other: { initialClip: 'stand' }, Twin: { initialClip: 'stand' } })
    // About two axes, so the turns do not commute and the order shows.
    const onSpine: Turn = [0, 0.7, 0]
    const onArm: Turn = [0.9, 0, 0]
    animatorOf(game, 'Hero').setBoneTurn('spine01', onSpine)
    animatorOf(game, 'Hero').setBoneTurn('arml', onArm)
    animatorOf(game, 'Other').setBoneTurn('arml', onArm)
    animatorOf(game, 'Other').setBoneTurn('spine01', onSpine)
    step(game, 3)

    expect(poseOf(game, 'Other', EVERY_BONE)).toEqual(poseOf(game, 'Hero', EVERY_BONE))
    expectTurned(game, 'spine01', onSpine)
    // The spine carries the arm, which then takes its own turn over that: x over y, as XYZ order reads them.
    expectTurned(game, 'arml', [0.9, 0.7, 0])
  })
})

const MOVES = '/moves.glb'
const kicks = (): { [url: string]: ArrayBuffer } => ({ [MOVES]: clipsGlb([turning('kick', ['leg.R'])]) })

/** The rig, its Model there and its animation file held back, with its left leg to read. */
async function firstLoad() {
  const held = heldFiles(kicks())
  const game = await rigGame([rigEntity('Rig', { animationFiles: [MOVES] })], held)
  const animator = animatorOf(game, 'Rig')
  const leg = (): number[] => quaternionOf(boneOf(game, 'Rig', 'legL'))
  await vi.waitFor(() => expect(game.assets.status.pending).toBe(1))
  await flush()
  return { game, animator, leg, arrive: () => held.settle(game, MOVES).then(flush) }
}

describe('a turn while the animation files load for the first time', () => {
  it('holds over the rest, changes and comes out', async () => {
    const { game, animator, leg, arrive } = await firstLoad()
    for (const turn of [[0.5, 0, 0], [0.7, 0, 0]] satisfies Turn[]) {
      animator.setBoneTurn('leg.L', turn)
      step(game, 2)
      expect(leg()).toEqual(about(turn))
    }
    animator.setBoneTurn('leg.L', null)
    step(game, 1)
    expect(leg()).toEqual([0, 0, 0, 1])

    animator.setBoneTurn('leg.L', [0.5, 0, 0])
    step(game, 1)
    await arrive()

    expect(leg()).toEqual(about([0.5, 0, 0]))
    step(game, 5)
    expect(leg()).toEqual(about([0.5, 0, 0]))
  })

  it('warns of a bone that the Model lacks once it is built, and once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, animator, arrive } = await firstLoad()
    animator.setBoneTurn('nose', TURN)
    step(game, 3)
    expect(warnings(warn, 'no bone "nose"')).toBe(0)

    await arrive()
    step(game, 5)

    expect(warnings(warn, 'no bone "nose"')).toBe(1)
  })
})

describe('a turn while the files of a changed list load', () => {
  it('holds over the held pose, changes and comes out', async () => {
    const { game, animator } = await animatedRig({ initialClip: 'walk' }, heldFiles(kicks()))
    step(game, 12)
    const leg = (): number[] => quaternionOf(boneOf(game, 'Rig', 'legL'))
    const pose = leg()
    const over = (turn: Turn): unknown[] => turnOf(turn).multiply(new THREE.Quaternion().fromArray(pose)).toArray().map((value) => match.closeTo(value, 6))
    animator.animationFiles = [MOVES]

    for (const turn of [[0, 0.5, 0], [0, 0, 0.7]] satisfies Turn[]) {
      animator.setBoneTurn('leg.L', turn)
      step(game, 3)
      expect(leg()).toEqual(over(turn))
    }
    animator.setBoneTurn('leg.L', null)
    step(game, 1)

    expect(leg()).toEqual(pose)
  })
})

describe('a turn that cannot be given', () => {
  it('of a bone the Model lacks, by three’s name too, warns once and changes nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await rigGame([rigEntity('Rig')])
    const animator = animatorOf(game, 'Rig')
    animator.setBoneTurn('legL', TURN)
    step(game, 1)
    expect(warnings(warn, 'no bone')).toBe(0)
    await game.assets.ready()

    step(game, 5)

    expect(warnings(warn, 'no bone "legL"')).toBe(1)
    expect(quaternionOf(boneOf(game, 'Rig', 'legL'))).toEqual([0, 0, 0, 1])
  })

  it('with a value that is not three finite numbers warns once and keeps the turn before', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await pair({ initialClip: 'stand' })
    const animator = animatorOf(game, 'Hero')
    animator.setBoneTurn('arml', TURN)

    animator.setBoneTurn('arml', [0, Number.NaN, 0])
    animator.setBoneTurn('arml', [Number.POSITIVE_INFINITY, 0, 0])
    // Plain JavaScript can pass what the type does not allow.
    animator.setBoneTurn('arml', undefined as unknown as null)
    step(game, 2)

    expectTurned(game, 'arml', TURN)
    expect(warnings(warn, 'setBoneTurn("arml") needs three finite numbers')).toBe(1)
  })
})

describe('a turn in an edit-mode preview', () => {
  it('is over the previewed clip, and the end of the preview takes the rig to its built pose', async () => {
    const { game, animator } = await animatedRig()
    game.simulate = false
    animator.setBoneTurn('leg.L', [0, 0, 0.5])
    animator.play('idle')

    animator.previewStep(1 / 60)
    const leg = (): number[] => quaternionOf(boneOf(game, 'Rig', 'legL'))
    expect(leg()).toEqual(about([0, 0, 0.5]))
    animator.previewReset()

    expect(leg()).toEqual([0, 0, 0, 1])
  })
})
