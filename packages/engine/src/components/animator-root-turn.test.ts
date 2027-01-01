// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { Component } from '../component.js'
import type { Game } from '../game.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { StateMachine } from '../state/state-machine.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { clipsGlb, UPRIGHT } from '../test-glb.js'
import { FLOOR } from '../test-physics-3d.js'
import { bonesOf, rigEntity, rigGame, step } from '../test-rig.js'
import { placeTrack, sceneOf, turnTrack } from '../test-skeleton.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { Collider } from './collider.js'
import { Model } from './model.js'
import { RigidBody } from './rigid-body.js'

use3dTestEnvironment()
afterEach(() => vi.unstubAllGlobals())

const QUARTER = Math.PI / 2
const UP = new THREE.Vector3(0, 1, 0)
const quaternion = (angle: number): THREE.Quaternion => new THREE.Quaternion().setFromAxisAngle(UP, angle)
const yawTrack = (times: number[], angles: number[]) => new THREE.QuaternionKeyframeTrack('root.quaternion', times, angles.flatMap((angle) => quaternion(angle).toArray()))
const TURN = new THREE.AnimationClip('turn', 1, [yawTrack([0, 1], [0, QUARTER])])
const ARC = new THREE.AnimationClip('arc', 1, [
  yawTrack([0, 0.5, 1], [0, QUARTER, QUARTER]),
  new THREE.VectorKeyframeTrack('root.position', [0, 0.5, 1], [0, 0, 0, 0, 0, 0, 2, 0, 0]),
])
const FORWARD = new THREE.AnimationClip('forward', 1, [new THREE.VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 0, 2])])

const CONTROLLER_YAW = 2 * Math.PI / 3

class StepTurn extends Component {
  static override componentName = 'StepTurn'
  static override updateAfter = ['Animator']
  override onUpdate(): void { this.entity.node.quaternion.copy(quaternion(CONTROLLER_YAW)) }
}

class AimTurn extends StepTurn {
  static override componentName = 'AimTurn'
  static override updateAfter = []
}

const rigOf = (game: Game) => defined(game.find('Rig'))
const animatorOf = (game: Game) => defined(rigOf(game).get(Animator))
const rootOf = (game: Game) => defined(bonesOf(rigOf(game))[0])
const yawOf = (game: Game): number => rigOf(game).node.rotation.y

async function turnGame(rig: SceneEntityJson, extras: SceneEntityJson[] = [], clips = [TURN, ARC, FORWARD]): Promise<Game> {
  const game = await rigGame([rig, ...extras], { clips, components: { Collider, RigidBody, StepTurn, AimTurn } })
  await game.assets.ready()
  return game
}

function turnRig(loop: boolean): SceneEntityJson {
  return rigEntity('Rig', { initialClip: 'turn', fade: 0, clips: { turn: { rootTurn: true, loop } } })
}

function expectFacing(game: Game, radians: number, drawnRadians = radians): void {
  expect(Math.abs(rigOf(game).node.quaternion.dot(quaternion(radians)))).toBeCloseTo(1, 6)
  const drawn = rootOf(game).getWorldQuaternion(new THREE.Quaternion())
  expect(Math.abs(drawn.dot(quaternion(drawnRadians)))).toBeCloseTo(1, 6)
}

describe('turns extracted from base clips', () => {
  it('keeps the facing and the mesh over it when the turn ends and another clip plays', async () => {
    const game = await turnGame(turnRig(false))
    step(game, 30)
    expectFacing(game, QUARTER / 2)
    step(game, 31)
    expect(animatorOf(game).clipFinished).toBe(true)
    expectFacing(game, QUARTER)
    animatorOf(game).play('idle')
    step(game, 1)
    expectFacing(game, QUARTER)
    expect(rigOf(game).position.toArray()).toEqual([0, 0, 0])
  })

  it('adds the last and first portions of a wrapped interval, never undoing the lap', async () => {
    const game = await turnGame(turnRig(true))
    step(game, 59)
    expectFacing(game, 59 * QUARTER / 60)
    step(game, 2)
    expect(animatorOf(game).clipProgress).toBeLessThan(0.03)
    expectFacing(game, 61 * QUARTER / 60)
  })

  it('reports a positive turn across +π, even when the next quaternion uses the opposite sign', async () => {
    const rig = rigEntity('Rig', { initialClip: 'cross', clips: { cross: { rootTurn: true } } })
    const cross = new THREE.AnimationClip('cross', 1, [yawTrack([0, 1], [3, -3])])
    const game = await turnGame(rig, [], [cross])
    step(game, 31)
    expect(animatorOf(game).inspectState().rootTurnRadians).toBeCloseTo((2 * Math.PI - 6) / 60, 7)
    const turned = (2 * Math.PI - 6) * 31 / 60
    expectFacing(game, turned, 3 + turned)
  })
})

describe('the turn of a clip the game moves (issue #562)', () => {
  it('turns by what the root does between the two seconds, forward and back', async () => {
    const game = await turnGame(turnRig(true))
    step(game, 30)

    animatorOf(game).setClipTime(0.8)
    step(game, 1)
    expectFacing(game, 0.8 * QUARTER)
    animatorOf(game).setClipTime(0.2)
    step(game, 1)

    expectFacing(game, 0.2 * QUARTER)
  })

  it('turns nothing placing a clip as it starts', async () => {
    const game = await turnGame(rigEntity('Rig', { fade: 0, clips: { turn: { rootTurn: true } } }))

    animatorOf(game).play('turn', { at: 0.5 })
    step(game, 1)

    expect(animatorOf(game).inspectState().rootTurnRadians).toBeCloseTo(QUARTER / 60, 6)
  })
})

it.each(['fade', 'blend'])('weighs each source’s turn by its share in a %s', async (mix) => {
  const blend = { param: 'mix', points: [{ clip: 'idle', at: 0 }, { clip: 'turn', at: 1 }], smoothing: 0 }
  const game = await turnGame(rigEntity('Rig', { initialClip: 'idle', fade: 0.5, clips: { turn: { rootTurn: true } }, blends: { Mix: blend } }))
  step(game, 1)
  const animator = animatorOf(game)
  animator.setParam('mix', 0.5)
  animator.play(mix === 'fade' ? 'turn' : 'Mix')
  step(game, 30)
  // For a fade, sum step weights k/30; for a blend, the entering mix's turn point takes half of each weight.
  expectFacing(game, QUARTER * (31 / 120) * (mix === 'fade' ? 1 : 0.5))
})

it('removes the twist from the interpolated glTF cubic sample, preserving its tilt', async () => {
  const to = quaternion(1).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.5)).toArray()
  const file = '/turn.glb'
  const track = { node: 'root', path: 'rotation', from: UPRIGHT, to, tangents: [[0.6, 0.1, -0.4, 0], [-0.1, 0.2, 0.5, 0]] } as const
  const a = rigEntity('Rig', { initialClip: 'cubic', animationFiles: [file], clips: { cubic: { rootTurn: true } } })
  const b = rigEntity('Original', { initialClip: 'cubic', animationFiles: [file] })
  const game = await rigGame([a, b], { files: { [file]: clipsGlb([{ name: 'cubic', seconds: 1, tracks: [track] }]) } })
  await game.assets.ready()
  step(game, 17)
  const original = defined(bonesOf(defined(game.find('Original')))[0]).quaternion
  const residual = rootOf(game).quaternion
  expect(Math.abs(residual.y)).toBeLessThan(1e-6)
  expect(Math.abs(residual.x)).toBeGreaterThan(0.01)
  expect(Math.abs(quaternion(yawOf(game)).multiply(residual).dot(original))).toBeCloseTo(1, 7)
})

it('turns the entity by a file’s clip under the name of its as as under its own (issue #558)', async () => {
  const file = '/spin.glb'
  const track = { node: 'root', path: 'rotation', from: UPRIGHT, to: quaternion(QUARTER).toArray() } as const
  const named = rigEntity('Rig', { initialClip: 'spin', fade: 0, animationFiles: [{ file, as: 'spin' }], clips: { spin: { rootTurn: true } } })
  const own = rigEntity('Original', { initialClip: 'mixamo.com', fade: 0, animationFiles: [file], clips: { 'mixamo.com': { rootTurn: true } } })
  const game = await rigGame([named, own], { files: { [file]: clipsGlb([{ name: 'mixamo.com', seconds: 1, tracks: [track] }]) } })
  await game.assets.ready()
  step(game, 30)

  expectFacing(game, QUARTER / 2)
  expect(defined(game.find('Original')).node.quaternion.toArray()).toEqual(rigOf(game).node.quaternion.toArray())
})

/** The same world-space trajectory, baked into two different armature bases. */
async function orientedRig(tilt: number, rootTurn: boolean, mirrored = false): Promise<Game> {
  const armature = new THREE.Object3D()
  armature.rotation.x = tilt
  const scene = sceneOf({ root: { at: [0, 0, 0] } }, { armature })
  const clip = rootTurn
    ? new THREE.AnimationClip('test', 1, [turnTrack(scene, 'root', [[0, [0, 0, 0]], [1, [0, QUARTER, 0]]])])
    : new THREE.AnimationClip('test', 1, [placeTrack(scene, 'root', [[0, [0, 0, 0]], [1, [0, 0.4, 2]]])])
  if (mirrored) armature.scale.x = -1
  const { game } = await ready3dGame(undefined, undefined, { models: { load: () => Promise.resolve({ scene, animations: [clip] }) } })
  const rig = rigEntity('Rig', { rootBone: 'root', initialClip: 'test', clips: { test: { rootMotion: !rootTurn, rootTurn, loop: false } } })
  loadScene(game, scene3d([rig]), registryOf({ Model, Animator, StateMachine }))
  await game.assets.ready()
  return game
}

it.each([0, QUARTER])('uses entity-space travel and keeps the vertical pose with armature tilt %s', async (tilt) => {
  const game = await orientedRig(tilt, false)
  step(game, 30)
  expect(rigOf(game).position.toArray()).toEqual([0, 0, match.closeTo(1, 6)])
  expect(rootOf(game).getWorldPosition(new THREE.Vector3()).toArray()).toEqual([0, match.closeTo(0.2, 6), match.closeTo(1, 6)])
})

it('uses the entity’s up axis to extract and compensate a turn on a tilted armature', async () => {
  const game = await orientedRig(QUARTER, true)
  step(game, 61)
  expectFacing(game, QUARTER)
})

it('reverses the requested turn when the armature is mirrored', async () => {
  const game = await orientedRig(0, true, true)
  step(game, 61)
  expect(yawOf(game)).toBeCloseTo(-QUARTER, 6)
  expect(Math.abs(rootOf(game).quaternion.w)).toBeCloseTo(1, 6)
})

const ARC_PROPS = { initialClip: 'arc', fade: 0, clips: { arc: { rootMotion: true, rootTurn: true, loop: false }, forward: { rootMotion: true } } }

it('travels along the new facing once, both within a turning clip and after a cut to forward travel', async () => {
  const game = await turnGame(rigEntity('Rig', ARC_PROPS))
  step(game, 61)
  expectFacing(game, QUARTER)
  expect(rigOf(game).position.toArray()).toEqual([match.closeTo(2, 6), 0, match.closeTo(0, 6)])
  animatorOf(game).play('forward')
  step(game, 30)
  expect(rigOf(game).position.toArray()).toEqual([match.closeTo(3, 6), 0, match.closeTo(0, 6)])
})

it('keeps the first sample’s facing in the pose and preserves the authored travel direction', async () => {
  const initial = QUARTER / 2
  const end = initial + QUARTER
  const arc = new THREE.AnimationClip('arc', 1, [
    yawTrack([0, 0.5, 1], [initial, end, end]),
    new THREE.VectorKeyframeTrack('root.position', [0, 0.5, 1], [0, 0, 0, 0, 0, 0, Math.SQRT2, 0, -Math.SQRT2]),
  ])
  const game = await turnGame(rigEntity('Rig', ARC_PROPS), [], [arc])
  step(game, 61)
  expectFacing(game, QUARTER, end)
  expect(rigOf(game).position.toArray()).toEqual([match.closeTo(Math.SQRT2, 6), 0, match.closeTo(-Math.SQRT2, 6)])
})

it('blends two traveling clips in a common frame after a turn', async () => {
  const clips = { ...ARC_PROPS.clips, forward: { rootMotion: true, fade: 0.25 } }
  const game = await turnGame(rigEntity('Rig', { ...ARC_PROPS, clips }))
  step(game, 45)
  animatorOf(game).play('forward')
  step(game, 15)
  // The outgoing clip has already made its quarter turn; both clips now ask for local forward travel.
  const [x, , z] = rigOf(game).position.toArray()
  expect(x).toBeCloseTo(1 + (4 * 7 + 2 * 8) / 60, 6)
  expect(z).toBeCloseTo(0, 6)
})

function giveBody(rig: SceneEntityJson, type: 'kinematic' | 'dynamic' | 'fixed'): void {
  rig.components?.push({ type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, offset: [0, 0.9, 0] } })
  if (type !== 'fixed') rig.components?.push({ type: 'RigidBody', props: { type } })
}

it.each(['AimTurn', 'StepTurn'])('adds to %s in either update order, with or without a body', async (type) => {
  const rig = turnRig(false)
  rig.components?.push({ type })
  const free = await turnGame(rig)
  giveBody(rig, 'kinematic')
  const walking = await turnGame(rig, [FLOOR])
  for (const game of [free, walking]) {
    step(game, 1)
    expectFacing(game, CONTROLLER_YAW + QUARTER / 60)
  }
})

it('turns a kinematic character once and sweeps its travel against a wall in the new facing', async () => {
  const rig = rigEntity('Rig', ARC_PROPS)
  giveBody(rig, 'kinematic')
  const wall = { name: 'Wall', position: [1.5, 1, 0], components: [{ type: 'Collider', props: { size: [1, 2, 4] } }] } satisfies SceneEntityJson
  const game = await turnGame(rig, [FLOOR, wall])
  step(game, 61)
  expectFacing(game, QUARTER)
  expect(rigOf(game).position.x).toBeCloseTo(0.6, 1)
  expect(rigOf(game).position.x).toBeLessThan(0.62)
  expect(rigOf(game).position.z).toBeCloseTo(0, 3)
  step(game, 15)
  expectFacing(game, QUARTER)
  expect(animatorOf(game).inspectState().rootTurnRadians).toBe(0)
})

it('updates a child sensor’s world pose before physics sees the root turn', async () => {
  const sensor = { name: 'Sensor', parent: 'Rig', position: [0, 0, 1], components: [{ type: 'Collider', props: { sensor: true } }] } satisfies SceneEntityJson
  const game = await turnGame(turnRig(false), [sensor])
  step(game, 1)
  const child = defined(game.find('Sensor'))
  const shape = defined(game.physics.recordOf(child)).shape
  expect(shape.translation()).toMatchObject({ x: match.closeTo(Math.sin(QUARTER / 60), 6), z: match.closeTo(Math.cos(QUARTER / 60), 6) })
})

it('turns an entity with a fixed Collider without changing the body’s rotation', async () => {
  const rig = turnRig(false)
  giveBody(rig, 'fixed')
  const game = await turnGame(rig)
  step(game, 61)
  expectFacing(game, QUARTER)
  const record = defined(game.physics.recordOf(rigOf(game)))
  expect(record.body.rotation()).toMatchObject({ x: 0, y: 0, z: 0, w: 1 })
})

it('does not move or turn the entity when a clip is played on a layer or previewed', async () => {
  const layer = await turnGame(rigEntity('Rig', { ...ARC_PROPS, initialClip: '', layers: { full: { bones: ['root'], clip: 'arc' } } }))
  const preview = await turnGame(rigEntity('Rig', ARC_PROPS))
  step(layer, 45)
  preview.simulate = false
  animatorOf(preview).previewStep(0.75)
  for (const game of [layer, preview]) {
    expect(rigOf(game).position.toArray()).toEqual([0, 0, 0])
    expect(yawOf(game)).toBe(0)
  }
  expect(Math.abs(rootOf(layer).quaternion.y)).toBeGreaterThan(0.5)
  expectFacing(preview, 0)
})

it('does not extract a turn from a shadowed clip of the Model with the same name', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const translation = new THREE.AnimationClip('turn', 1, FORWARD.tracks)
  const game = await turnGame(turnRig(false), [], [TURN, translation])
  step(game, 30)
  expect(yawOf(game)).toBe(0)
  expect(animatorOf(game).inspectState().rootTurnRadians).toBe(0)
  expect(rootOf(game).position.z).toBeCloseTo(1, 6)
})

it('ignores a non-boolean rootTurn loaded from scene props and warns once', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const game = await turnGame(rigEntity('Rig', { initialClip: 'turn', clips: { turn: { rootTurn: 'yes' } } }))
  step(game, 30)
  expect(yawOf(game)).toBe(0)
  expect(Math.abs(rootOf(game).quaternion.y)).toBeGreaterThan(0.3)
  expect(warn.mock.calls.filter(([message]) => String(message).includes('clips.turn.rootTurn must be true or false'))).toHaveLength(1)
})
