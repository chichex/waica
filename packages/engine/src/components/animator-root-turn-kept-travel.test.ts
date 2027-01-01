// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { bonesOf, rigEntity, rigGame, step } from '../test-rig.js'
import { defined } from '../test-support.js'
import { Collider } from './collider.js'
import { RigidBody } from './rigid-body.js'

use3dTestEnvironment()

const QUARTER = Math.PI / 2
const UP = new THREE.Vector3(0, 1, 0)
const quaternion = (angle: number): THREE.Quaternion => new THREE.Quaternion().setFromAxisAngle(UP, angle)
const yawTrack = (times: number[], angles: number[]) =>
  new THREE.QuaternionKeyframeTrack('root.quaternion', times, angles.flatMap((angle) => quaternion(angle).toArray()))

const ARC = new THREE.AnimationClip('arc', 1, [
  yawTrack([0, 0.5, 1], [0, QUARTER, QUARTER]),
  new THREE.VectorKeyframeTrack('root.position', [0, 0.5, 1], [0, 0, 0, 0, 0, 0, 2, 0, 0]),
])

it('counter-rotates kept root travel when rootTurn runs without rootMotion', async () => {
  const rig = rigEntity('Rig', { initialClip: 'arc', fade: 0, clips: { arc: { rootTurn: true, rootMotion: false, loop: false } } })
  const game = await rigGame([rig], { clips: [ARC] })
  await game.assets.ready()
  step(game, 61)
  const entity = defined(game.find('Rig'))
  const root = defined(bonesOf(entity)[0])
  entity.node.updateMatrixWorld(true)
  const world = root.getWorldPosition(new THREE.Vector3())
  expect(entity.position.toArray()).toEqual([0, 0, 0])
  expect(entity.node.rotation.y).toBeCloseTo(QUARTER, 3)
  expect(world.x).toBeCloseTo(2, 2)
  expect(world.z).toBeCloseTo(0, 2)
})

it.each([true, false])('leaves the facing of a dynamic body to physics and says so once (asleep: %s)', async (asleep) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const turn = new THREE.AnimationClip('turn', 1, [yawTrack([0, 1], [0, QUARTER])])
  const rig = rigEntity('Rig', { initialClip: 'turn', fade: 0, clips: { turn: { rootTurn: true, loop: false } } })
  rig.components?.push({ type: 'Collider' }, { type: 'RigidBody', props: { type: 'dynamic' } })
  const sensor = { name: 'Sensor', parent: 'Rig', position: [0, 0, 1] as [number, number, number], components: [{ type: 'Collider', props: { sensor: true } }] }
  const game = await rigGame([rig, sensor], { clips: [turn], components: { Collider, RigidBody } })
  await game.assets.ready()
  const entity = defined(game.find('Rig'))
  const body = defined(game.physics.recordOf(entity)).body
  if (asleep) body.sleep()
  step(game, 30)
  // A turn that held only while the body slept would depend on when Rapier lets it sleep, and be lost on waking.
  expect(Math.abs(entity.node.quaternion.w)).toBeCloseTo(1, 6)
  body.wakeUp()
  step(game, 1)
  expect(Math.abs(entity.node.quaternion.w)).toBeCloseTo(1, 6)
  // What hangs from the body stays where its entity is drawn.
  const child = defined(game.find('Sensor'))
  const shape = defined(game.physics.recordOf(child)).shape.translation()
  expect(shape.x - child.position.x).toBeCloseTo(0, 6)
  expect(shape.z - child.position.z).toBeCloseTo(0, 6)
  expect(warn.mock.calls.filter(([message]) => /root turn does not change the facing of a dynamic RigidBody/.test(String(message)))).toHaveLength(1)
  warn.mockRestore()
})
