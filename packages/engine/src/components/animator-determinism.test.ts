// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { flush } from '../assets/test-helpers.js'
import { Component } from '../component.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { clipsGlb, turning } from '../test-glb.js'
import { md5 } from '../test-md5.js'
import { FLOOR } from '../test-physics-3d.js'
import { bonesOf, heldFiles, RIG_URL, rigBytes, rigEntity, rigGame, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import type { Game } from '../game.js'
import { Animator } from './animator.js'
import { Collider } from './collider.js'
import { RigidBody } from './rigid-body.js'
import { pausedFadeTraces } from '../physics-3d/test-ragdolls.js'

use3dTestEnvironment()

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A Game whose one entity draws the rig and walks from the start. */
async function walkingRig(): Promise<Game> {
  const game = await rigGame([rigEntity('Walker', { initialClip: 'walk' })])
  await game.assets.ready()
  return game
}

/** Every bone's quaternion and position, in skeleton order, exactly as three holds them. */
function poses(game: Game): number[][] {
  return bonesOf(defined(game.find('Walker'))).map((bone) => [...bone.quaternion.toArray(), ...bone.position.toArray()])
}

/** md5 of every bone's quaternion and position rounded to 1e-6, in skeleton order. */
function poseDigest(game: Game): string {
  const rounded = (value: number): string => (Math.round(value * 1e6) / 1e6).toFixed(6)
  return md5(poses(game).map((pose) => pose.map(rounded).join(',')).join(';'))
}

/** The digest of the rig's bind pose (root at the origin, each leg at its hang point, every rotation identity): what a mixer that never ran would give. */
const BIND_DIGEST = md5(
  [
    '0.000000,0.000000,0.000000,1.000000,0.000000,0.000000,0.000000',
    '0.000000,0.000000,0.000000,1.000000,0.175000,0.900000,0.000000',
    '0.000000,0.000000,0.000000,1.000000,-0.175000,0.900000,0.000000',
  ].join(';'),
)

describe('the animation is deterministic (issue #166 CA-8)', () => {
  // 110 steps = 1.8333 s: two walk cycles (0.8 s each) and 0.2333 s into the
  // third, between the swing keyframe at 0.2 s and the identity at 0.4 s. A
  // multiple of 0.4 s would land on an identity keyframe, where a mixer that
  // never ran gives the same bones (review of PR #168).
  const STEPS = 110

  it('gives two Games loading the same scene bit-identical bones after 110 steps of walk', async () => {
    const first = await walkingRig()
    const second = await walkingRig()

    step(first, STEPS)
    step(second, STEPS)

    expect(poses(first)).toEqual(poses(second))
    expect(poses(first)).toHaveLength(3)
    // The clip actually ran: a leg is well away from its bind pose, not a float hair from it.
    expect(Math.abs(defined(defined(poses(first)[1])[0]))).toBeGreaterThan(0.1)
  })

  it('reaches the committed pose hash on every platform: the rig walking for 110 steps', async () => {
    const game = await walkingRig()

    step(game, STEPS)

    const digest = poseDigest(game)
    expect(digest).not.toBe(BIND_DIGEST)
    expect(digest).toBe('9c47039d9040fbe2f2bc994e2c57fa31')
  })
})

/** A Game whose one entity mixes: per-clip fades and a blend over the rig's three clips, and any other props given. */
async function mixingRig(more: Record<string, unknown> = {}): Promise<Game> {
  const game = await rigGame([
    rigEntity('Walker', {
      fade: 0.2,
      clips: { jump: { fade: 0.3 }, Move: { fade: 0.1 } },
      blends: { Move: { param: 'speed', points: [{ clip: 'idle', at: 0 }, { clip: 'walk', at: 1 }, { clip: 'jump', at: 2 }], smoothing: 0.15 } },
      ...more,
    }),
  ])
  await game.assets.ready()
  return game
}

/** What the script does at a step: plays, interrupts fades and changes the parameter. */
const SCRIPT = new Map<number, (animator: Animator) => void>([
  [0, (animator) => animator.play('walk')],
  [20, (animator) => {
    animator.setParam('speed', 0.7)
    animator.play('Move')
  }],
  [26, (animator) => animator.setParam('speed', 1.6)],
  [40, (animator) => animator.play('jump')],
  [45, (animator) => animator.play('Move')],
  [70, (animator) => animator.setParam('speed', 0.2)],
  [90, (animator) => animator.play('idle')],
  [93, (animator) => animator.play('Move')],
])

it('resumes a paused crossfade with the exact same pose and remaining fade', async () => {
  const [resumed, uninterrupted] = await pausedFadeTraces()
  expect(resumed).toEqual(uninterrupted)
})

describe('the mixing is deterministic (issue #205 CA-9)', () => {
  it('gives two Games bit-identical bones after 120 steps of a blend, per-clip fades, interrupted fades and parameter changes', async () => {
    const games = [await mixingRig(), await mixingRig()]
    for (const game of games) {
      const animator = defined(defined(game.find('Walker')).get(Animator))
      for (let frame = 0; frame < 120; frame += 1) {
        SCRIPT.get(frame)?.(animator)
        step(game, 1)
      }
    }
    const [first, second] = games.map((game) => poses(defined(game)))

    expect(first).toEqual(second)
    expect(poseDigest(defined(games[0]))).not.toBe(BIND_DIGEST)
  })
})

/** What a layer on one leg does over the mixing script: it fades in, is interrupted, plays a one-shot to its end and stops another half way. */
const LAYER_SCRIPT = new Map<number, (animator: Animator) => void>([
  [10, (animator) => animator.playLayer('left', 'jump')],
  [16, (animator) => animator.stopLayer('left')],
  [21, (animator) => animator.playLayer('left', 'walk')],
  [42, (animator) => animator.playLayer('left', 'jump')],
  [90, (animator) => animator.playLayer('left', 'jump')],
  [97, (animator) => animator.stopLayer('left')],
])

describe('the layers are deterministic (issue #460)', () => {
  it('gives two Games bit-identical bones after 100 steps of a base and a layer that fade, stop and interrupt each other', async () => {
    const props = { clips: { jump: { fade: 0.3, loop: false }, Move: { fade: 0.1 } }, layers: { left: { bones: ['leg.L'] } } }
    const games = [await mixingRig(props), await mixingRig(props)]
    for (const game of games) {
      const animator = defined(defined(game.find('Walker')).get(Animator))
      for (let frame = 0; frame < 100; frame += 1) {
        SCRIPT.get(frame)?.(animator)
        LAYER_SCRIPT.get(frame)?.(animator)
        step(game, 1)
      }
      expect(defined(animator.inspectState().layers).left).toEqual({ current: null, weights: { jump: match.any(Number) } })
    }
    const [first, second] = games.map((game) => poses(defined(game)))

    expect(first).toEqual(second)
  })
})

/** What an additive layer does over the mixing script and under the layer of the other one: it fades in, its weight changes in the middle of fades, and a one-shot plays to its end. */
const ADDITIVE_SCRIPT = new Map<number, (animator: Animator) => void>([
  [5, (animator) => animator.playLayer('hit', 'walk')],
  [9, (animator) => animator.setLayerWeight('hit', 0.4)],
  [24, (animator) => animator.setLayerWeight('hit', 0.9)],
  [44, (animator) => animator.playLayer('hit', 'jump')],
  [50, (animator) => animator.setLayerWeight('hit', 0.3)],
  [92, (animator) => animator.playLayer('hit', 'walk')],
])

describe('the additive layers are deterministic (issue #465)', () => {
  it('gives two Games bit-identical bones after 100 steps of a base, an additive layer and one over it, with changes of weight', async () => {
    const layers = { hit: { mode: 'additive', reference: 'idle' }, left: { bones: ['leg.L'] } }
    const props = { clips: { jump: { fade: 0.3, loop: false }, Move: { fade: 0.1 } } }
    const games = [await mixingRig({ ...props, layers }), await mixingRig({ ...props, layers }), await mixingRig({ ...props, layers: { left: layers.left } })]
    for (const [index, game] of games.entries()) {
      const animator = defined(defined(game.find('Walker')).get(Animator))
      for (let frame = 0; frame < 100; frame += 1) {
        for (const script of index < 2 ? [SCRIPT, LAYER_SCRIPT, ADDITIVE_SCRIPT] : [SCRIPT, LAYER_SCRIPT]) script.get(frame)?.(animator)
        step(game, 1)
      }
    }
    const [first, second, without] = games.map(poses)

    expect(first).toEqual(second)
    expect(first).not.toEqual(without)
  })
})

const MOVES_URL = '/moves.glb'

/** The Animator's pose hash after each of 40 frames from Assets Ready, with the rig and its animation file arriving in the given order. */
async function hashesArriving(order: readonly string[], components: SceneEntityJson['components']): Promise<string[]> {
  const { files, settle } = heldFiles({ [RIG_URL]: rigBytes(), [MOVES_URL]: clipsGlb([turning('wave', ['leg.L'])]) })
  const game = await rigGame([{ name: 'Walker', components }], { files })
  for (const url of order) await settle(game, url)
  await game.assets.ready()
  const animator = defined(defined(game.find('Walker')).get(Animator))
  const hashes: string[] = []
  for (let frame = 0; frame < 40; frame += 1) {
    step(game, 1)
    // Settle reactions run between two frames, as between real ones.
    await flush()
    hashes.push(animator.inspectState().poseHash)
  }
  return hashes
}

describe('an animation file keeps it deterministic (issue #441)', () => {
  const model = { type: 'Model', props: { src: RIG_URL } }
  const animator = { type: 'Animator', props: { animationFiles: [MOVES_URL], initialClip: 'wave' } }

  it.each([
    ['the Model listed first', [model, animator]],
    ['the Animator listed first', [animator, model]],
  ])('gives the same pose at every step whichever file settles first, with %s', async (_case, components) => {
    const modelFirst = await hashesArriving([RIG_URL, MOVES_URL], components)
    const movesFirst = await hashesArriving([MOVES_URL, RIG_URL], components)

    expect(movesFirst).toEqual(modelFirst)
    // The clip ran: nearly every frame has a pose of its own.
    expect(new Set(modelFirst).size).toBeGreaterThan(30)
  })
})

/** Root-motion clips over the rig's root (issue #207): a 1 s dash of 2 along +z with a hop, and a 0.5 s strafe of 1 along +x. */
const ROOT_CLIPS = [
  new THREE.AnimationClip('dash', 1, [new THREE.VectorKeyframeTrack('root.position', [0, 0.5, 1], [0, 0, 0, 0, 0.2, 1, 0, 0, 2])]),
  new THREE.AnimationClip('strafe', 0.5, [new THREE.VectorKeyframeTrack('root.position', [0, 0.5], [0, 0, 0, 1, 0, 0])]),
]

class TurningController extends Component {
  static override componentName = 'TurningController'
  static override updateAfter = ['Animator']
  override onUpdate(): void {
    this.entity.node.rotation.y += 0.01
  }
}

/** A kinematic rig on the floor, turned 30°, 0.6 from the wall its first dash slides along; its strafe also plays inside a blend. */
async function rootMotionRig(rootBone?: string): Promise<Game> {
  const animator = {
    rootBone,
    fade: 0.2,
    clips: { dash: { rootMotion: true, loop: false, fade: 0.1 }, strafe: { rootMotion: true, speed: 1.3 } },
    blends: { Move: { param: 'speed', points: [{ clip: 'idle', at: 0 }, { clip: 'strafe', at: 1 }], smoothing: 0.15 } },
  }
  const walker: SceneEntityJson = {
    ...rigEntity('Walker', animator),
    position: [0, 0, 0],
    rotation: [0, 30, 0],
    components: [
      ...(rigEntity('Walker', animator).components ?? []),
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, offset: [0, 0.9, 0] } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
      ...(rootBone ? [{ type: 'TurningController' }] : []),
    ],
  }
  const wall: SceneEntityJson = { name: 'Wall', position: [0, 1, 1.5], components: [{ type: 'Collider', props: { size: [6, 2, 1] } }] }
  const clips = rootBone ? ROOT_CLIPS.map((clip) => {
    const named = clip.clone()
    for (const track of named.tracks) track.name = 'legL.position'
    return named
  }) : ROOT_CLIPS
  const game = await rigGame([FLOOR, wall, walker], { clips, components: { Collider, RigidBody, TurningController } })
  await game.assets.ready()
  return game
}

/** What the root-motion script does at a step: dashes into the wall, strafes, blends, fades and walks on top. */
const ROOT_SCRIPT = new Map<number, (animator: Animator, body: RigidBody) => void>([
  [0, (animator) => animator.play('dash')],
  [40, (animator) => animator.play('strafe')],
  [55, (animator, body) => {
    animator.setParam('speed', 0.6)
    animator.play('Move')
    body.desiredVelocity = { x: -1, z: -2 }
  }],
  [80, (animator) => animator.setParam('speed', 1)],
  [95, (animator, body) => {
    animator.play('dash')
    body.desiredVelocity = { x: 0, z: 0 }
  }],
])

/** md5 of the walker's position rounded to 1e-6. */
function positionDigest(game: Game): string {
  const rounded = (value: number): string => (Math.round(value * 1e6) / 1e6).toFixed(6)
  return md5(defined(game.find('Walker')).position.toArray().map(rounded).join(','))
}

it('repeats travel, facing and pose hash on every step of a traveling turn (issue #509)', async () => {
  const clip = new THREE.AnimationClip('turn', 1, [
    new THREE.VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 1, 0.2, 1]),
    new THREE.QuaternionKeyframeTrack('root.quaternion', [0, 1], [0, 0, 0, 1, 0.1, 0.7, 0.1, 0.7]),
  ])
  const trace = async () => {
    const rig = rigEntity('Walker', { initialClip: 'turn', clips: { turn: { rootTurn: true, rootMotion: true } } })
    const game = await rigGame([rig], { clips: [clip] })
    await game.assets.ready()
    const walker = defined(game.find('Walker'))
    const animator = defined(walker.get(Animator))
    return Array.from({ length: 95 }, () => {
      step(game, 1)
      return { at: walker.position.toArray(), facing: walker.node.quaternion.toArray(), poseHash: animator.inspectState().poseHash }
    })
  }
  const first = await trace()
  expect(await trace()).toEqual(first)
  expect(first[0]?.facing).not.toEqual(first.at(-1)?.facing)
  expect(first[0]?.at).not.toEqual(first.at(-1)?.at)
  expect(new Set(first.map(({ poseHash }) => poseHash)).size).toBeGreaterThan(10)
})

describe('root motion is deterministic (issue #207)', () => {
  it('gives two Games bit-identical positions after 150 steps of root motion through the controller, fades and a blend, at the committed digest', async () => {
    const games = [await rootMotionRig(), await rootMotionRig()]
    for (const game of games) {
      const walker = defined(game.find('Walker'))
      const animator = defined(walker.get(Animator))
      const body = defined(walker.get(RigidBody))
      for (let frame = 0; frame < 150; frame += 1) {
        ROOT_SCRIPT.get(frame)?.(animator, body)
        step(game, 1)
      }
    }
    const [first, second] = games.map((game) => defined(defined(game).find('Walker')).position.toArray())

    expect(first).toEqual(second)
    // It moved, off both axes: the 30° yaw turns every travel.
    expect(Math.abs(defined(defined(first)[0]))).toBeGreaterThan(0.1)
    expect(Math.abs(defined(defined(first)[2]))).toBeGreaterThan(0.1)
    // Moved by issue #336: the walker now rests 0.02 above the floor (ADR 0057).
    expect(positionDigest(defined(games[0]))).toBe('d4bf8b7d7bd72c6ea41cfc90d560471f')
  })

  it('repeats positions, requested deltas and pose hashes on every step with a named joint and a later turn', async () => {
    const trace = async () => {
      const game = await rootMotionRig('leg.L')
      const walker = defined(game.find('Walker'))
      const animator = defined(walker.get(Animator))
      const body = defined(walker.get(RigidBody))
      return Array.from({ length: 150 }, (_, frame) => {
        ROOT_SCRIPT.get(frame)?.(animator, body)
        step(game, 1)
        const { rootBone, rootMotion, poseHash } = animator.inspectState()
        return { at: walker.position.toArray(), rootBone, rootMotion, poseHash }
      })
    }
    const first = await trace()
    expect(await trace()).toEqual(first)
    expect(first[0]).toMatchObject({ rootBone: 'leg.L', rootMotion: { x: match.closeTo((2 / 60) * Math.sin(Math.PI / 6 + 0.01), 7) } })
    expect(new Set(first.map(({ poseHash }) => poseHash)).size).toBeGreaterThan(10)
  })
})
