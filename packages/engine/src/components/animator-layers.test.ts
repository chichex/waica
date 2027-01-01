// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import type { Game } from '../game.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { animatorOf, bodies, EVERY_BONE, LEGS, LIBRARY_URL, MOVES_URL, near, poseOf, rebuildModel, RENAMED_ARM, TORSO, TWINS_URL } from '../test-layered-body.js'
import { bonesOf, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import type { Animator } from './animator.js'
import type { AnimatorLayerState } from './animator-state.js'

// Issue #460, ADR 0068: an Animator plays a clip on part of the skeleton over
// what the rest of the body plays. `Hero` has the layer and `Plain` is its twin
// without one, which shows what the base alone gives.

use3dTestEnvironment()

/** Twelve steps of 1/60 s: halves and quarters fall on whole steps. */
const FADE = 0.2
const FADE_STEPS = 12

const layerOf = (game: Game, layer = 'arms'): AnimatorLayerState => defined(defined(animatorOf(game, 'Hero').inspectState().layers)[layer])

/** A hero whose `arms` layer takes the torso, beside its twin, both with `base`. */
function pair(base: Record<string, unknown>, layer: Record<string, unknown> = {}): Promise<Game> {
  return bodies({ Hero: { ...base, layers: { arms: { bones: ['spine.01'], ...layer } } }, Plain: base })
}

/** Each bone `share` of the way from its rotation in one pose to the one in the other. */
function between(from: readonly number[][], to: readonly number[][], share: number): number[][] {
  const quaternion = (values: readonly number[] | undefined): THREE.Quaternion => new THREE.Quaternion().fromArray(defined(values))
  return from.map((bone, index) => quaternion(bone).slerp(quaternion(to[index]), share).toArray())
}

describe('the bones of a layer (issue #460)', () => {
  it('are the ones it names with everything under them: they follow its clip, and the rest the base', async () => {
    const game = await bodies({
      Hero: { initialClip: 'walk', layers: { arms: { bones: ['spine.01'], clip: 'block' } } },
      Plain: { initialClip: 'walk' },
      Blocker: { initialClip: 'block' },
    })
    step(game, 20)

    expect(poseOf(game, 'Hero', TORSO)).toEqual(near(poseOf(game, 'Blocker', TORSO)))
    expect(poseOf(game, 'Hero', LEGS)).toEqual(poseOf(game, 'Plain', LEGS))
    expect(poseOf(game, 'Hero', LEGS)).not.toEqual(near(poseOf(game, 'Blocker', LEGS)))
  })

  it('follow the base where its clip does not move them', async () => {
    const game = await pair({ initialClip: 'walk' }, { clip: 'wave' })
    step(game, 20)

    const [spine, arm, hand] = poseOf(game, 'Hero', TORSO)
    const [baseSpine, baseArm, baseHand] = poseOf(game, 'Plain', TORSO)
    expect([spine, hand]).toEqual([baseSpine, baseHand])
    expect(arm).not.toEqual(baseArm)
  })

  it('leave the others bit for bit as without the layer, through fades of both that interrupt each other', async () => {
    const game = await pair({ initialClip: 'walk', fade: FADE, clips: { strike: { loop: false } } })
    const layered: Readonly<Record<number, (hero: Animator) => void>> = {
      3: (hero) => hero.playLayer('arms', 'block'), 11: (hero) => hero.stopLayer('arms'), 15: (hero) => hero.playLayer('arms', 'strike'), 44: (hero) => hero.playLayer('arms', 'block'),
    }
    const base: Readonly<Record<number, string>> = { 8: 'run', 13: 'fall', 17: 'walk', 40: 'run' }
    for (let frame = 0; frame < 60; frame += 1) {
      layered[frame]?.(animatorOf(game, 'Hero'))
      const clip = base[frame]
      if (clip) for (const name of ['Hero', 'Plain']) animatorOf(game, name).play(clip)
      step(game, 1)
      expect(poseOf(game, 'Hero', LEGS), `step ${frame + 1}`).toEqual(poseOf(game, 'Plain', LEGS))
    }
  })
})

describe('the bone a layer names (issue #465)', () => {
  it.each([
    ['the name the glb gives it, though three gave it to another node', 'arm.l'],
    ['the name three gave it', RENAMED_ARM],
  ])('is found by %s', async (_case, bone) => {
    const game = await bodies({ Hero: { initialClip: 'walk', layers: { arm: { bones: [bone], clip: 'block' } } }, Plain: { initialClip: 'walk' }, Blocker: { initialClip: 'block' } }, TWINS_URL)
    step(game, 10)

    expect(poseOf(game, 'Hero', [RENAMED_ARM, 'hand.l'])).toEqual(near(poseOf(game, 'Blocker', [RENAMED_ARM, 'hand.l'])))
    expect(poseOf(game, 'Hero', [...LEGS, 'spine.01'])).toEqual(poseOf(game, 'Plain', [...LEGS, 'spine.01']))
  })

  it('is found by three’s name where the file’s extras put something else in place of the glb’s', async () => {
    const game = await bodies({ Hero: { initialClip: 'walk', layers: { all: { bones: ['hips'], clip: 'block' } } }, Blocker: { initialClip: 'block' } }, TWINS_URL)
    step(game, 10)

    expect(poseOf(game, 'Hero', LEGS)).toEqual(near(poseOf(game, 'Blocker', LEGS)))
  })

  it('is one of its own Model, never one of an entity that hangs from it when the Model is built again', async () => {
    const layers = { arm: { bones: ['arm.l'], clip: 'block' } }
    const game = await bodies({ Hero: { initialClip: 'stand', layers }, Plain: { initialClip: 'stand' }, Held: { initialClip: 'run' }, Runner: { initialClip: 'run' } })
    defined(game.find('Held')).attach(defined(game.find('Hero')), { bone: 'hand.l' })
    step(game, 5)
    await rebuildModel(game, 'Hero')
    step(game, 10)

    expect(layerOf(game, 'arm')).toEqual({ current: 'block', weights: { block: 1 } })
    // Held has the same bones by the same names: its legs hang from the hand that the layer takes.
    expect(poseOf(game, 'Hero', LEGS)).toEqual(poseOf(game, 'Plain', LEGS))
    expect(poseOf(game, 'Held', EVERY_BONE)).toEqual(poseOf(game, 'Runner', EVERY_BONE))
  })
})

/** The torso of the two clips that hold a pose, each on its own. */
async function heldPoses(): Promise<{ stand: number[][]; block: number[][] }> {
  const game = await bodies({ Stand: { initialClip: 'stand' }, Block: { initialClip: 'block' } })
  step(game, 1)
  return { stand: poseOf(game, 'Stand', TORSO), block: poseOf(game, 'Block', TORSO) }
}

describe('the fades of a layer (issue #460)', () => {
  it('mix the clip with the base by its weight, and an interrupted one leaves from the weight it had', async () => {
    const { stand, block } = await heldPoses()
    const game = await pair({ initialClip: 'stand', fade: FADE })
    const hero = animatorOf(game, 'Hero')
    const trace: number[] = []
    const run = (frames: number): void => {
      for (let frame = 0; frame < frames; frame += 1) {
        step(game, 1)
        const weight = layerOf(game).weights.block ?? 0
        trace.push(weight)
        // The pose is where the weight says on every step, so a weight that never jumps is a pose that never does.
        expect(poseOf(game, 'Hero', TORSO)).toEqual(near(between(stand, block, weight)))
      }
    }
    hero.playLayer('arms', 'block')
    run(6)
    hero.stopLayer('arms')
    run(3)
    hero.playLayer('arms', 'block')
    run(FADE_STEPS)

    // Up to half way, a quarter of that half back down, and from there up to 1.
    const expected = [...[1, 2, 3, 4, 5, 6].map((n) => n / 12), ...[1, 2, 3].map((n) => 0.5 - n / 24), ...Array.from({ length: 12 }, (_, n) => 0.375 + (0.625 * (n + 1)) / 12)]
    expect(trace).toEqual(expected.map((weight) => match.closeTo(weight, 9)))
  })
})

describe('how long the fades of a layer last (issue #460)', () => {
  it('is the same when the game asks for the same thing on every step', async () => {
    const game = await pair({ initialClip: 'walk', fade: FADE })
    const each = (ask: (hero: Animator) => void): void => {
      for (let frame = 0; frame < FADE_STEPS; frame += 1) {
        ask(animatorOf(game, 'Hero'))
        step(game, 1)
      }
    }
    each((hero) => hero.playLayer('arms', 'block'))
    expect(layerOf(game)).toEqual({ current: 'block', weights: { block: 1 } })
    expect(poseOf(game, 'Hero', TORSO)).not.toEqual(near(poseOf(game, 'Plain', TORSO)))
    each((hero) => hero.stopLayer('arms'))

    expect(layerOf(game)).toEqual({ current: null, weights: {} })
    expect(poseOf(game, 'Hero', TORSO)).toEqual(poseOf(game, 'Plain', TORSO))
  })

  it('is the clip’s own fade on the way in and the Animator’s on the way back to the body', async () => {
    const game = await pair({ initialClip: 'stand', fade: FADE, clips: { block: { fade: 0 } } })
    animatorOf(game, 'Hero').playLayer('arms', 'block')
    step(game, 1)
    expect(layerOf(game).weights).toEqual({ block: 1 })
    animatorOf(game, 'Hero').stopLayer('arms')
    step(game, 6)

    expect(layerOf(game).weights).toEqual({ block: match.closeTo(0.5, 9) })
  })
})

describe('a one-shot on a layer (issue #460)', () => {
  it.each([
    ['walks on', 'walk', false],
    ['holds the last pose of a one-shot of its own', 'fall', true],
  ])('gives its bones back when it ends while the base %s, and tells its end apart from the base’s', async (_case, initialClip, baseFinished) => {
    const game = await pair({ initialClip, fade: 0.1, clips: { strike: { loop: false }, fall: { loop: false } } })
    const hero = animatorOf(game, 'Hero')
    step(game, 40)
    hero.playLayer('arms', 'strike')
    // 0.25 s are 15 steps.
    step(game, 14)
    expect([hero.layerFinished('arms'), hero.clipFinished]).toEqual([false, baseFinished])
    step(game, 2)
    expect([hero.layerFinished('arms'), hero.clipFinished]).toEqual([true, baseFinished])
    step(game, 6)

    expect(layerOf(game)).toEqual({ current: null, weights: {} })
    expect(poseOf(game, 'Hero', TORSO)).toEqual(poseOf(game, 'Plain', TORSO))
    expect(hero.layerFinished('arms')).toBe(true)
  })

  it('plays again when asked again, and is not finished from the next request on', async () => {
    const game = await pair({ initialClip: 'walk', clips: { strike: { loop: false } } })
    const hero = animatorOf(game, 'Hero')
    hero.playLayer('arms', 'strike')
    step(game, 30)
    expect(hero.layerFinished('arms')).toBe(true)
    hero.playLayer('arms', 'strike')
    expect(hero.layerFinished('arms')).toBe(false)
    expect(layerOf(game).current).toBe('strike')
    step(game, 30)
    expect(hero.layerFinished('arms')).toBe(true)
    hero.stopLayer('arms')

    expect(hero.layerFinished('arms')).toBe(false)
  })
})

describe('two layers and root motion (issue #460)', () => {
  it('gives a bone two layers take to the last one declared, even while that one is silent', async () => {
    const layers = { torso: { bones: ['spine.01'], clip: 'block' }, arm: { bones: ['arm.l'] } }
    const game = await bodies({ Hero: { initialClip: 'walk', layers }, Plain: { initialClip: 'walk' }, Striker: { initialClip: 'block' } })
    step(game, 20)

    const [spine, ...arm] = poseOf(game, 'Hero', TORSO)
    expect([spine]).toEqual(near(poseOf(game, 'Striker', ['spine.01'])))
    expect(arm).toEqual(poseOf(game, 'Plain', ['arm.l', 'hand.l']))
  })

  it('never moves the entity by a clip with root motion', async () => {
    const base = { initialClip: 'stand', clips: { dash: { rootMotion: true } } }
    const game = await bodies({ Hero: { ...base, layers: { all: { bones: ['hips'], clip: 'dash' } } }, Dasher: { ...base, initialClip: 'dash' } })
    step(game, 30)

    expect(defined(game.find('Dasher')).position.z).toBeCloseTo(1, 5)
    expect(defined(game.find('Hero')).position.toArray()).toEqual([0, 0, 0])
    expect(animatorOf(game, 'Hero').inspectState().rootMotion).toEqual({ x: 0, z: 0 })
  })

  it('holds the root of a clip with inPlace as that of one with rootMotion, and moves nobody (issue #564)', async () => {
    const hero = (mark: string): Record<string, unknown> => ({ initialClip: 'stand', clips: { dash: { [mark]: true } }, layers: { all: { bones: ['hips'], clip: 'dash' } } })
    const game = await bodies({ Hero: hero('inPlace'), Moved: hero('rootMotion') })
    step(game, 30)

    const hips = (name: string): number[] => defined(bonesOf(defined(game.find(name)))[0]).position.toArray()
    expect(hips('Hero')).toEqual(hips('Moved'))
    expect(hips('Hero')).toEqual([0, 1, 0])
    expect(defined(game.find('Hero')).position.toArray()).toEqual([0, 0, 0])
  })
})

describe('the clips of other files on a layer (issue #460)', () => {
  it.each([
    ['made for the same skeleton', 'salute', MOVES_URL],
    ['converted by a bone map', 'raise', { file: LIBRARY_URL, boneMap: 'library' }],
    ['named by its entry (issue #558)', 'greet', { file: MOVES_URL, as: 'greet' }],
    ['converted and named by its entry (issue #558)', 'lift', { file: LIBRARY_URL, boneMap: 'library', as: 'lift' }],
  ])('plays one %s on the bones the layer names as the Model’s glb does', async (_case, clip, file) => {
    const animationFiles = [file]
    const game = await bodies({
      Hero: { animationFiles, initialClip: 'walk', layers: { arm: { bones: ['arm.l'], clip } } },
      Plain: { animationFiles, initialClip: 'walk' },
      Whole: { animationFiles, initialClip: clip },
    })
    step(game, 10)

    expect(poseOf(game, 'Hero', ['arm.l'])).toEqual(near(poseOf(game, 'Whole', ['arm.l'])))
    expect(poseOf(game, 'Hero', ['arm.l'])).not.toEqual(near(poseOf(game, 'Plain', ['arm.l'])))
    const rest = [...LEGS, 'spine.01']
    expect(poseOf(game, 'Hero', rest)).toEqual(poseOf(game, 'Plain', rest))
  })
})
