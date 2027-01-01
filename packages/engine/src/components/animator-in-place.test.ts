// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import type { Game } from '../game.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { StateMachine } from '../state/state-machine.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { bonesOf, rigEntity, rigGame, step } from '../test-rig.js'
import { blenderArmature, placeOf, placeTrack, sceneOf, type TestSkeleton } from '../test-skeleton.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { RootFrame } from './animator-root-frame.js'
import { Model } from './model.js'

// Issue #564: a clip with `inPlace` holds its root on x and z as one with root
// motion does, and hands that travel to nobody.

use3dTestEnvironment()

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Over the rig's `root`: `dash` travels 2 along +z in 1 s, hopping 0.2 up half way; `strafe` travels 1 along +x every 0.5 s cycle. */
const DASH = new THREE.AnimationClip('dash', 1, [new THREE.VectorKeyframeTrack('root.position', [0, 0.5, 1], [0, 0, 0, 0, 0.2, 1, 0, 0, 2])])
const STRAFE = new THREE.AnimationClip('strafe', 0.5, [new THREE.VectorKeyframeTrack('root.position', [0, 0.5], [0, 0, 0, 1, 0, 0])])
const quarterTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
/** Turns the root a quarter while it travels 2 along +x. */
const ARC = new THREE.AnimationClip('arc', 1, [
  new THREE.QuaternionKeyframeTrack('root.quaternion', [0, 1], [0, 0, 0, 1, ...quarterTurn.toArray()]),
  new THREE.VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 2, 0, 0]),
])

async function clipGame(animator: Record<string, unknown>): Promise<Game> {
  const game = await rigGame([rigEntity('Rig', animator)], { clips: [DASH, STRAFE, ARC] })
  await game.assets.ready()
  return game
}

const animatorOf = (game: Game): Animator => defined(defined(game.find('Rig')).get(Animator))
const entityOf = (game: Game) => defined(game.find('Rig'))
const rootOf = (game: Game): THREE.Bone => defined(bonesOf(entityOf(game))[0])
const warnings = (warn: { mock: { calls: readonly (readonly unknown[])[] } }, text: string) => warn.mock.calls.filter(([message]) => String(message).includes(text))

/** A loaded Game whose `Rig` draws a scene of the test's own, with `clip` as its only one. */
async function sceneGame(scene: THREE.Group, clip: THREE.AnimationClip, animator: Record<string, unknown>): Promise<Game> {
  const { game } = await ready3dGame(undefined, undefined, { models: { load: () => Promise.resolve({ scene, animations: [clip] }) } })
  const rig: SceneEntityJson = rigEntity('Rig', animator)
  loadScene(game, scene3d([rig]), registryOf({ Model, Animator, StateMachine }))
  await game.assets.ready()
  return game
}

const modelOf = (game: Game): THREE.Object3D => defined(defined(entityOf(game).get(Model)).handle).root

describe('a clip with inPlace (issue #564)', () => {
  it('holds the root on x and z through a loop and past its wrap, with its height, and moves nobody', async () => {
    const game = await clipGame({ initialClip: 'dash', clips: { dash: { inPlace: true } } })

    for (let frame = 1; frame <= 75; frame += 1) {
      step(game, 1)
      const time = (frame % 60) / 60
      const { x, y, z } = rootOf(game).position
      expect([x, z], `step ${frame}`).toEqual([0, 0])
      expect(y, `step ${frame}`).toBeCloseTo(0.4 * Math.min(time, 1 - time), 5)
      expect(entityOf(game).position.toArray(), `step ${frame}`).toEqual([0, 0, 0])
      expect(animatorOf(game).inspectState().rootMotion).toEqual({ x: 0, z: 0 })
    }
  })

  it('strays only by the share of a clip without the mark in a blend', async () => {
    const blend = { param: 'mix', points: [{ clip: 'dash', at: 0 }, { clip: 'strafe', at: 1 }], smoothing: 0 }
    const game = await clipGame({ initialClip: 'Mix', clips: { dash: { inPlace: true } }, blends: { Mix: blend } })
    animatorOf(game).setParam('mix', 0.5)

    // A third of the shared 0.75 s cycle: half of the strafe's third of a unit, and half of the dash's height.
    step(game, 15)

    expect(rootOf(game).position.toArray()).toEqual([match.closeTo(1 / 6, 5), match.closeTo(0.4 / 6, 5), 0])
    expect(entityOf(game).position.toArray()).toEqual([0, 0, 0])
  })

  it('strays only by the share of a clip without the mark in a fade', async () => {
    const game = await clipGame({ initialClip: 'dash', fade: 0.5, clips: { dash: { inPlace: true } } })
    step(game, 6)
    animatorOf(game).play('strafe')

    // Half way through the fade, the strafe is half way through its cycle.
    step(game, 15)

    const { x, z } = rootOf(game).position
    expect([x, z]).toEqual([match.closeTo(0.25, 5), 0])
    expect(entityOf(game).position.toArray()).toEqual([0, 0, 0])
  })
})

describe('inPlace beside the other root options (issue #564)', () => {
  it('is ignored with rootMotion, with one warning: the entity travels', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await clipGame({ initialClip: 'dash', clips: { dash: { rootMotion: true, inPlace: true } } })

    step(game, 30)

    expect(entityOf(game).position.toArray()).toEqual([0, 0, match.closeTo(1, 5)])
    expect(rootOf(game).position.z).toBe(0)
    expect(warnings(warn, 'clips.dash.inPlace is ignored')).toHaveLength(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('leaves rootTurn working: the entity turns as with it alone, and the root holds still', async () => {
    const both = await clipGame({ initialClip: 'arc', clips: { arc: { rootTurn: true, inPlace: true, loop: false } } })
    step(both, 30)
    const facing = entityOf(both).node.quaternion.toArray()
    const root = rootOf(both).position.toArray()
    const turned = await clipGame({ initialClip: 'arc', clips: { arc: { rootTurn: true, loop: false } } })
    step(turned, 30)

    expect(facing).toEqual(entityOf(turned).node.quaternion.toArray())
    expect(entityOf(both).node.rotation.y).toBeCloseTo(Math.PI / 4, 6)
    expect(entityOf(both).position.toArray()).toEqual([0, 0, 0])
    expect(root).toEqual([0, 0, 0])
  })
})

describe('inPlace with nothing to hold (issue #564)', () => {
  it('leaves a clip with no position track on the root as it is, warning once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const marked = await clipGame({ initialClip: 'walk', clips: { walk: { inPlace: true } } })
    step(marked, 15)
    const pose = animatorOf(marked).inspectState().poseHash
    const plain = await clipGame({ initialClip: 'walk' })
    step(plain, 15)

    expect(pose).toBe(animatorOf(plain).inspectState().poseHash)
    expect(warnings(warn, 'has inPlace but never moves the root bone "root"')).toHaveLength(1)
  })

  it('leaves a clip of a model without a skeleton as it is, warning once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const scene = sceneOf({ root: { at: [0, 0, 0] } }, { skin: false })
    const clip = new THREE.AnimationClip('slide', 1, [placeTrack(scene, 'root', [[0, [0, 0, 0]], [1, [0, 0, 2]]])])
    const game = await sceneGame(scene, clip, { initialClip: 'slide', clips: { slide: { inPlace: true } } })

    step(game, 30)

    expect(defined(modelOf(game).getObjectByName('root')).position.z).toBeCloseTo(1, 5)
    expect(warnings(warn, 'has inPlace but the file has no skeleton')).toHaveLength(1)
  })

  it('ignores a value that is not true or false, warning once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await clipGame({ initialClip: 'dash', clips: { dash: { inPlace: 'yes' } } })

    step(game, 15)

    expect(rootOf(game).position.z).toBeCloseTo(0.5, 5)
    expect(warnings(warn, 'clips.dash.inPlace must be true or false')).toHaveLength(1)
  })
})

it('holds the rootBone the Animator names at its rest x and z, keeping its height (issue #564)', async () => {
  const scene = sceneOf({ root: { at: [0, 0, 0] }, hips: { at: [0.125, 1, -0.25], parent: 'root' } })
  const roll = new THREE.AnimationClip('roll', 1, [new THREE.VectorKeyframeTrack('hips.position', [0, 1], [0.625, 1, 0.75, 1.125, 1.5, 2.75])])
  const game = await sceneGame(scene, roll, { rootBone: 'hips', initialClip: 'roll', clips: { roll: { inPlace: true } } })

  step(game, 30)

  expect(defined(bonesOf(entityOf(game))[1]).position.toArray()).toEqual([0.125, match.closeTo(1.25, 6), -0.25])
  expect(entityOf(game).position.toArray()).toEqual([0, 0, 0])
})

const SKELETON: TestSkeleton = { root: { at: [0, 0, 0] }, hips: { at: [0, 1, 0], parent: 'root' } }

describe('a layer on a rig turned above its root (issue #564)', () => {
  it.each([
    // Replacing, the layer holds the first key's x and z; additive, it adds no travel to the rest.
    ['inPlace', 'replacing', 0.3],
    ['rootMotion', 'replacing', 0.3],
    ['inPlace', 'additive', 0],
    ['rootMotion', 'additive', 0],
  ] as const)('holds x and z of a clip with %s as the entity sees them and keeps its height, %s', async (mark, mode, z) => {
    // An armature as exported with Z up: the joint's own y is the travel, and its z the height.
    const scene = sceneOf(SKELETON, { armature: blenderArmature() })
    const walk = new THREE.AnimationClip('walk', 1, [placeTrack(scene, 'root', [[0, [0, 0, 0.3]], [0.5, [0, 0.4, 1.3]], [1, [0, 0, 2.3]]])])
    const layer = { bones: ['root'], clip: 'walk', ...(mode === 'additive' ? { mode } : {}) }
    const game = await sceneGame(scene, walk, { clips: { walk: { [mark]: true } }, layers: { full: layer } })

    for (const frames of [15, 60]) {
      step(game, frames)
      const model = modelOf(game)
      model.updateWorldMatrix(true, true)
      expect(placeOf(model, 'root').toArray()).toEqual([match.closeTo(0, 5), match.closeTo(0.2, 5), match.closeTo(z, 5)])
    }
    expect(entityOf(game).position.toArray()).toEqual([0, 0, 0])
  })

  it('takes the horizontal part out of a glTF spline’s keys and tangents', () => {
    const armature = blenderArmature()
    armature.scale.setScalar(1)
    const bone = new THREE.Bone()
    const entity = new THREE.Group().add(armature.add(bone))
    // Two keys of in-tangent, value and out-tangent, in the armature's frame, whose z is up.
    const spline = new THREE.VectorKeyframeTrack('root.position', [0, 1], [1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2, 3, 10, 11, 12, 7, 8, 9])

    const held = new RootFrame(bone, entity).holdKeys(spline)

    const expected = [0, 0, 3, 4, 5, 6, 0, 0, 9, 0, 0, 3, 4, 5, 12, 0, 0, 9]
    expect([...held.values]).toEqual(expected.map((value) => match.closeTo(value, 5)))
    expect(spline.values[0]).toBe(1)
  })
})
