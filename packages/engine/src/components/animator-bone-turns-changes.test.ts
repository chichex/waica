// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type * as THREE from 'three/webgpu'
import type { Game } from '../game.js'
import { assemblyOf, CAPSULE, WALK_BODY } from '../physics-3d/test-ragdolls.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { animatorOf, EVERY_BONE, poseOf, rebuildModel } from '../test-layered-body.js'
import { FLOOR } from '../test-physics-3d.js'
import { bonesOf, quaternionOf, rigEntity, rigGame, step } from '../test-rig.js'
import { defined } from '../test-support.js'
import type { Animator } from './animator.js'
import { Collider } from './collider.js'
import { Ragdoll } from './ragdoll.js'
import { RigidBody } from './rigid-body.js'
import { about, After, afterAnimator, boneOf, expectAsTwin, expectTurned, pair, TURN, turnOf, type Turn } from './test-bone-turns.js'

// Issue #566, ADR 0095: a turn goes on through what changes the mixer, the
// game's own code on a bone, a rebuilt Model and a ragdoll.

use3dTestEnvironment()

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const WALKING = { initialClip: 'walk', fade: 0.2 }
const CUTTING = { initialClip: 'walk', fade: 0 }
const LAYERED = { ...WALKING, layers: { upper: { bones: ['spine.01'] }, hit: { mode: 'additive', bones: ['spine.01'] } } }
/** `wave` moves the arm alone, so only the layer moves the hand. */
const COVERED = { initialClip: 'wave', fade: 0.2, layers: { upper: { bones: ['spine.01'], clip: 'stand' } } }

const play = (clip: string) => (animator: Animator): void => animator.play(clip)
const stopUpper = (animator: Animator): void => animator.stopLayer('upper')

const CHANGES = [
  { through: 'a fade to another clip', props: WALKING, bone: 'arml', change: play('run') },
  { through: 'a cut to another clip', props: CUTTING, bone: 'arml', change: play('run') },
  { through: 'a fade to a clip with no track for the bone', props: WALKING, bone: 'hips', change: play('wave') },
  { through: 'a cut to a clip with no track for the bone', props: CUTTING, bone: 'hips', change: play('wave') },
  { through: 'a layer that replaces', props: LAYERED, bone: 'arml', change: (animator: Animator) => animator.playLayer('upper', 'stand') },
  { through: 'an additive layer', props: LAYERED, bone: 'arml', change: (animator: Animator) => animator.playLayer('hit', 'run') },
  { through: 'a layer that leaves a bone no other clip moves', props: COVERED, bone: 'handl', change: stopUpper },
  { through: 'a layer that leaves it with no fade', props: { ...COVERED, fade: 0 }, bone: 'handl', change: stopUpper },
]

const TIMES = [
  { asked: 'between steps', when: (_game: Game, work: () => void) => work() },
  {
    // What is asked then shows from the next step on, so that step goes by first.
    asked: 'after the Animator',
    when: (game: Game, work: () => void) => {
      afterAnimator(game, 'Twin', work)
      step(game, 1)
    },
  },
]

describe.each(TIMES)('a turn over what changes the mixer, asked $asked', ({ when }) => {
  it.each(CHANGES)('holds once through $through, and then leaves no trace', async ({ props, bone, change }) => {
    const game = await pair(props)
    animatorOf(game, 'Hero').setBoneTurn(bone, TURN)
    step(game, 3)

    when(game, () => {
      change(animatorOf(game, 'Hero'))
      change(animatorOf(game, 'Twin'))
    })
    for (let count = 0; count < 20; count += 1) {
      step(game, 1)
      expectTurned(game, bone, TURN)
    }
    animatorOf(game, 'Hero').setBoneTurn(bone, null)
    step(game, 1)

    expectAsTwin(game)
  })
})

describe('what a game turns by hand after the Animator', () => {
  it('goes on as without turns on a bone that has none, with a turn on another bone and a play in that step', async () => {
    const game = await pair({ initialClip: 'stand', fade: 0.2 })
    animatorOf(game, 'Hero').setBoneTurn('legl', TURN)
    step(game, 2)
    for (const name of ['Hero', 'Twin']) {
      defined(game.find(name)).add(After).work = () => {
        boneOf(game, name, 'handl').rotateY(0.1)
      }
    }
    const hands = (name: string): number[] => quaternionOf(boneOf(game, name, 'handl'))

    for (let count = 0; count < 30; count += 1) {
      if (count === 10) for (const name of ['Hero', 'Twin']) animatorOf(game, name).play('wave')
      step(game, 1)
      expect(hands('Hero')).toEqual(hands('Twin'))
    }
  })

  it('lasts that step on a bone that has a turn, and the next one puts it back', async () => {
    const game = await pair({ initialClip: 'stand' })
    for (const name of ['Hero', 'Twin']) animatorOf(game, name).setBoneTurn('arml', TURN)
    step(game, 2)

    afterAnimator(game, 'Hero', () => boneOf(game, 'Hero', 'arml').rotateY(0.5))
    step(game, 1)
    expect(poseOf(game, 'Hero', EVERY_BONE)).not.toEqual(poseOf(game, 'Twin', EVERY_BONE))
    step(game, 1)

    expectAsTwin(game)
  })
})

describe('a turn over a Model that is built again', () => {
  it('is there as soon as the new one is built, and in its steps', async () => {
    const game = await pair({ initialClip: 'stand' })
    animatorOf(game, 'Hero').setBoneTurn('arml', TURN)
    step(game, 3)
    const old = boneOf(game, 'Hero', 'arml')

    await rebuildModel(game, 'Hero')
    const arm = boneOf(game, 'Hero', 'arml')
    expect(arm).not.toBe(old)
    // Over the rest, as the new one stands before its first step.
    expect(quaternionOf(arm)).toEqual(about(TURN))
    step(game, 3)

    expectTurned(game, 'arml', TURN)
  })
})

/** The rig in the air with a turn on its left leg, one step after physics took it over. */
async function fallingWalker() {
  const entry = rigEntity('Walker', { initialClip: 'idle' })
  const walking = { ...entry, position: [0, 3, 0] as Turn, components: [...defined(entry.components), ...WALK_BODY] }
  const game = await rigGame([FLOOR, walking], { components: { Collider, RigidBody } })
  await game.assets.ready()
  const entity = defined(game.find('Walker'))
  const animator = animatorOf(game, 'Walker')
  animator.setBoneTurn('leg.L', [0.8, 0, 0])
  step(game, 5)
  const ragdoll = entity.add(Ragdoll, { bones: ['root', 'leg.L'].map((bone) => ({ bone, ...CAPSULE })) })
  expect(ragdoll.goLimp()).toBe(true)
  step(game, 1)
  const leg = (): THREE.Quaternion => boneOf(game, 'Walker', 'legL').quaternion
  const pose = (): number[][] => bonesOf(entity).map((bone) => [...bone.position.toArray(), ...bone.quaternion.toArray()])
  return { game, animator, ragdoll, leg, pose }
}

describe('a turn and a ragdoll', () => {
  it.each<[string, Turn | null]>([
    ['another turn', [-0.4, 0, 0]],
    ['taking it out', null],
  ])('falls from the turned pose, ignores %s until it is back and then takes it, once', async (_case, next) => {
    const [changed, left] = [await fallingWalker(), await fallingWalker()]
    expect(assemblyOf(changed.game, 'Walker').limbs).toHaveLength(2)
    expect(changed.leg().angleTo(turnOf([0.8, 0, 0]))).toBeLessThan(0.1)

    changed.animator.setBoneTurn('leg.L', next)
    for (let count = 0; count < 20; count += 1) {
      step(changed.game, 1)
      step(left.game, 1)
      expect(changed.pose()).toEqual(left.pose())
    }
    expect(changed.ragdoll.recover()).toBe(true)
    const expected = turnOf(next ?? [0, 0, 0])
    expect(changed.leg().angleTo(expected)).toBeLessThan(1e-5)
    step(changed.game, 10)

    expect(changed.leg().angleTo(expected)).toBeLessThan(1e-5)
  })
})
