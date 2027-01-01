// @vitest-environment happy-dom
import { Quaternion, Vector3 } from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import named from '../../fixtures/hinges-by-name.json'
import { loadScene, type PrefabJson, type SceneEntityJson, type SceneJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, physicsFixture, worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import type { RapierBody } from './rapier-module.js'
import { box, REST, walker } from './test-character-overlap.js'
import { BALL_LINK, ballOf, CHAIN, door, gapOf, live, revoluteOf, ZERO_GRAVITY } from './test-hinges.js'
import { boxFile, modelled, modelledFixture, ShapedModels } from './test-model-collider.js'

use3dTestEnvironment()

function shot(side: number): SceneEntityJson {
  return {
    name: 'Shot', position: [1.7, 1.1, 2 * side], components: [
      { type: 'Collider', props: { shape: 'sphere', radius: 0.2 } },
      { type: 'RigidBody', props: { mass: 0.6, velocity: [0, 0, -7 * side] } },
    ],
  }
}

function angles(fixture: PhysicsFixture, frames: number): number[] {
  const { state } = live(fixture)
  return Array.from({ length: frames }, () => {
    fixture.step(1)
    return state()[0]
  })
}

it.each([1, -1])('a thrown body swings the door from side %s to its limit and the door returns', async (side) => {
  const frame = box('Frame', [0, 1.15, 0], { size: [0.1, 2.2, 0.1] })
  const leaf = door({ hingeTarget: 'Frame', hingeLimits: true, hingeMinAngle: -30, hingeMaxAngle: 35, hingeReturn: true, hingeReturnAngle: 8, hingeStiffness: 5, hingeDamping: 2 })
  const fixture = await physicsFixture([leaf, frame, shot(side)], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  const { body, world, state } = live(fixture)
  const joint = revoluteOf(fixture, body)
  expect(world.raw.bodies.len()).toBe(3)
  expect(world.raw.impulseJoints.len()).toBe(1)
  expect(joint.body1().handle).toBe(world.recordOf(defined(fixture.game.find('Frame')))?.body.handle)
  const trace = angles(fixture, 75)
  const extreme = side > 0 ? Math.max(...trace) : Math.min(...trace)
  expect(extreme).toBeCloseTo(side > 0 ? 35 : -30, -1)
  expect(gapOf(joint)).toBeLessThan(0.015)
  fixture.step(600)
  fixture.step(600)
  expect(state()[0]).toBeCloseTo(8, 0)
})

it('uses a single direct joint when the two local axes differ', async () => {
  const frame = { ...box('Frame', [0, 1.15, 0], { size: [0.1, 2, 0.1] }), rotation: [55, 35, 15] as [number, number, number] }
  const leaf = door({ hingeTarget: 'Frame', hingeLimits: true, hingeMinAngle: -70, hingeMaxAngle: 70 })
  const fixture = await physicsFixture([frame, { ...leaf, rotation: [0, 13, 0] }, shot(1)], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  const { body, state, world } = live(fixture)
  const joint = revoluteOf(fixture, body)
  expect(state()[0]).toBeCloseTo(0)
  const axis = ({ x, y, z, w }: ReturnType<RapierBody['rotation']>) => new Vector3(1, 0, 0).applyQuaternion(new Quaternion(x, y, z, w))
  expect(axis(joint.frameX1()).distanceTo(axis(joint.frameX2()))).toBeGreaterThan(0.5)
  expect(Math.max(...angles(fixture, 65))).toBeGreaterThan(25)
  expect(gapOf(joint)).toBeLessThan(0.015)
  expect(world.raw.impulseJoints.len()).toBe(1)
  expect(world.raw.bodies.len()).toBe(3)
})

it('shares one fixed collider-less anchor across world hinges', async () => {
  const fixture = await physicsFixture([door(), { ...door({ hingeTarget: null }), name: 'Other Door', position: [10, 1.15, 0] }])
  fixture.step(30)
  const first = revoluteOf(fixture, live(fixture).body)
  const other = revoluteOf(fixture, live(fixture, 'Other Door').body)
  expect(first.body1().handle).toBe(other.body1().handle)
  expect(first.body1().isFixed()).toBe(true)
  expect(first.body1().numColliders()).toBe(0)
  expect(worldOf(fixture.game).raw.bodies.len()).toBe(3)
  expect(gapOf(first)).toBeLessThan(0.001)
})

function checkInstances(fixture: PhysicsFixture): void {
  const { game } = fixture
  const world = worldOf(game)
  const gates = game.entities.filter(({ name }) => name === 'Gate')
  expect(gates).toHaveLength(2)
  for (const gate of gates) {
    const frame = defined(gate.children.find(({ name }) => name === 'Frame'))
    const latch = defined(gate.children.find(({ name }) => name === 'Latch'))
    const leaf = defined(world.recordOf(gate)).body
    expect(revoluteOf(fixture, leaf).body1().handle).toBe(defined(world.recordOf(frame)).body.handle)
    expect(revoluteOf(fixture, defined(world.recordOf(latch)).body).body1().handle).toBe(leaf.handle)
  }
}

describe('hinge targets', () => {
  it('matches root to child and child to root within each instance, then falls back to the scene', async () => {
    const fixture = await physicsFixture([])
    const { game, registry, step } = fixture
    const scene = { ...named.scene, simulation: ZERO_GRAVITY } as unknown as SceneJson
    loadScene(game, scene, { ...registry, prefabs: named.prefabs as unknown as Record<string, PrefabJson> })
    step(1)
    checkInstances(fixture)
    const world = worldOf(game)
    const external = revoluteOf(fixture, live(fixture, 'External Leaf').body)
    const frame = defined(game.find('waica:level-frame'))
    expect(external.body1().handle).toBe(defined(world.recordOf(frame)).body.handle)
    expect(world.raw.impulseJoints.len()).toBe(5)
    frame.destroy()
    expect(external.isValid()).toBe(false)
    step(1)
    expect(world.raw.impulseJoints.len()).toBe(4)
  })

  it.each(['', 'Door', 'Frame', 'Missing', 'Decoration', 42])('does not turn an invalid name %s into a world anchor', async (hingeTarget) => {
    const frame = box('Frame', [10, 0, 0], {})
    const fixture = await physicsFixture([door({ hingeTarget }), frame, frame, { name: 'Decoration' }])
    fixture.step(1)
    expect(worldOf(fixture.game).raw.impulseJoints.len()).toBe(0)
    expect(worldOf(fixture.game).raw.bodies.len()).toBe(3)
  })
})

it('leaves invalid hinge fields and ineligible leaves unjointed at runtime', async () => {
  const invalid = [
    { hingeAxis: [0, 0, 0] }, { hingePivot: [0, 0, 1e200] }, { hingeEnabled: 'yes' },
    { hingeLimits: true, hingeMinAngle: 20, hingeMaxAngle: 10 },
    { hingeLimits: true, hingeReturn: true, hingeReturnAngle: 120 },
    { hingeReturn: true, hingeDamping: -1 }, { lockRotations: true }, { type: 'kinematic' },
  ]
  const leaves = invalid.map((props, i): SceneEntityJson => ({ ...door(props), name: `Leaf${i}`, position: [i * 5, 1.15, 0] }))
  const fixture = await physicsFixture(leaves, { simulation: ZERO_GRAVITY })
  fixture.step(1)
  expect(worldOf(fixture.game).raw.impulseJoints.len()).toBe(0)
  expect(worldOf(fixture.game).raw.bodies.len()).toBe(leaves.length)
})

it('keeps the leaf at its scene pose, out of collisions until the frame loads', async () => {
  const model = boxFile([0.1, 2, 0.1])
  const models = new ShapedModels()
  models.hold(model)
  const frame = modelled('Frame', model, { shape: 'hull', position: [0, 1.15, 0] })
  const fixture = await modelledFixture([door({ hingeTarget: 'Frame' }), frame, shot(1)], { models, settle: false })
  await vi.waitFor(() => expect(fixture.game.physics.state).toBe('ready'))
  const { body, state, world } = live(fixture)
  const closed = body.translation()
  fixture.step(30)
  expect(world.raw.impulseJoints.len()).toBe(0)
  expect(body.translation()).toEqual(closed)
  expect(body.rotation()).toMatchObject({ x: 0, y: 0, z: 0, w: 1 })
  expect(live(fixture, 'Shot').body.translation().z).toBeLessThan(-1)

  models.release(model)
  await fixture.game.assets.ready()
  fixture.step(1)
  expect(body.isEnabled()).toBe(true)
  expect(new Vector3().copy(body.translation()).distanceTo(closed)).toBeLessThan(0.002)
  expect(gapOf(revoluteOf(fixture, body))).toBeLessThan(0.002)
  expect(state()[0]).toBeCloseTo(0, 4)
})

it.each(['Frame', 'Door'])('keeps zero and remounts only once when rebuilding %s', async (endpoint) => {
  const frame = box('Frame', [0, 1, 0], {})
  const fixture = await physicsFixture([frame, door({ hingeTarget: 'Frame' })], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  const leaf = live(fixture)
  leaf.rigid.restoreState?.([38, 0])
  const before = revoluteOf(fixture, leaf.body)
  leaf.world.attach(defined(fixture.game.find(endpoint)))
  expect(before.isValid()).toBe(false)
  fixture.step(2)
  expect(leaf.world.raw.impulseJoints.len()).toBe(1)
  const rebuilt = live(fixture)
  expect(gapOf(revoluteOf(fixture, rebuilt.body))).toBeLessThan(0.002)
  expect(rebuilt.state()[0]).toBeCloseTo(38, 2)
})

it('measures its pivot again when the hinge is given another target', async () => {
  const post = box('Frame', [-0.5, 1.15, 0], { size: [0.2, 2.2, 0.2] })
  const fixture = await physicsFixture([post, door()], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  const leaf = live(fixture)
  leaf.rigid.hingeTarget = 'Frame'
  leaf.world.attach(leaf.entity)
  fixture.step(3)
  const rebuilt = live(fixture)
  const joint = revoluteOf(fixture, rebuilt.body)
  expect(joint.body1().handle).toBe(defined(rebuilt.world.recordOf(defined(fixture.game.find('Frame')))).body.handle)
  expect(gapOf(joint)).toBeLessThan(0.002)
  // The pivot the world held is not read as a place on the post: the door stays where it hangs.
  expect(rebuilt.body.translation().x).toBeCloseTo(1, 3)
  expect(rebuilt.body.translation().y).toBeCloseTo(1.15, 3)
  expect(rebuilt.state()[0]).toBeCloseTo(0, 2)
})

it('a character pushes the door aside and walks through it', async () => {
  const left = box('Left wall', [-2.1, 1.2, 0], { size: [4, 2.4, 0.16] })
  const right = box('Right wall', [4.15, 1.2, 0], { size: [4, 2.4, 0.16] })
  const player = walker([1.4, 0.02, 2.5], { height: 2.3, radius: 0.5, offset: [0, 1.15, 0] })
  const fixture = await physicsFixture([player, door({ hingeLimits: true }), FLOOR, left, right])
  fixture.step(5)
  const character = live(fixture, 'Walker')
  character.rigid.desiredVelocity = { x: 0, z: -6 }
  fixture.step(100)
  character.rigid.desiredVelocity = { x: 0, z: 0 }
  fixture.step(45)
  expect(character.entity.position.z).toBeLessThan(-1)
  expect(character.entity.position.x).toBeGreaterThan(0.4)
  expect(character.entity.position.x).toBeLessThan(1.65)
  expect(live(fixture).state()[0]).toBeGreaterThan(20)
})

const AXES = ['x', 'y', 'z'] as const
const SWIVELS = [null, 'Frame'].flatMap((target) => AXES.map((axis) => ({ target, axis })))

it.each(SWIVELS)('swivels independently about $axis when attached to $target', async ({ target: hingeTarget, axis }) => {
  const frame = { ...box('Frame', [0, 1.15, 0], { size: [0.1, 2, 0.1] }), rotation: [55, 35, 15] as [number, number, number] }
  const leaf = door({ hingeType: 'ball', hingeTarget, hingeAxis: [0, 0, 0], hingeLimits: true, hingeMinAngle: 0, hingeMaxAngle: 0 })
  const fixture = await physicsFixture(hingeTarget ? [leaf, frame] : [leaf], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  const { body, world } = live(fixture)
  const joint = ballOf(fixture, body)
  expect(joint.contactsEnabled()).toBe(false)
  expect(joint.body1().numColliders()).toBe(hingeTarget ? 1 : 0)
  expect(world.raw.impulseJoints.len()).toBe(1)
  body.setAngvel({ x: 0, y: 0, z: 0, [axis]: 1.5 }, true)
  fixture.step(15)
  const rotation = body.rotation()
  expect(Math.abs(rotation[axis])).toBeGreaterThan(0.015)
  for (const other of AXES.filter((candidate) => candidate !== axis)) expect(Math.abs(rotation[other])).toBeLessThan(0.005)
  expect(gapOf(joint)).toBeLessThan(0.004)
})

it('does not mount a ball when the computed anchor is outside the joint range', async () => {
  const frame = box('Frame', [0, -1.5e19, 0], {})
  const leaf = door({ hingeType: 'ball', hingeTarget: 'Frame', hingePivot: [0, 1.5e19, 0] })
  const fixture = await physicsFixture([leaf, frame])
  fixture.step(1)
  const { body, world } = live(fixture)
  expect(world.raw.impulseJoints.len()).toBe(0)
  expect(body.isEnabled()).toBe(false)
})

it('waits through an untied intermediate support, then swings and settles with overlapping neighbours', async () => {
  const file = boxFile([0.6, 0.2, 0.6])
  const models = new ShapedModels()
  models.hold(file)
  const anchor = modelled('Anchor', file, { shape: 'hull', position: [0, 4, 0] })
  const fixture = await modelledFixture([...CHAIN, anchor], { models, settle: false })
  await vi.waitFor(() => expect(fixture.game.physics.state).toBe('ready'))
  const links = CHAIN.map(({ name }) => live(fixture, name))
  fixture.step(40)
  expect(worldOf(fixture.game).raw.impulseJoints.len()).toBe(0)
  links.forEach(({ body }, i) => {
    expect(body.isEnabled()).toBe(false)
    expect(new Vector3().copy(body.translation()).toArray()).toEqual(CHAIN[i]?.position)
  })

  models.release(file)
  await fixture.game.assets.ready()
  fixture.step(1)
  const joints = links.map(({ body }) => ballOf(fixture, body))
  const tip = defined(links[0]).body
  tip.applyImpulse({ x: 2, y: 0, z: 1 }, true)
  fixture.step(20)
  expect(tip.translation().x).toBeGreaterThan(0.2)
  expect(live(fixture, 'Middle').body.translation().x).toBeGreaterThan(0.03)
  for (const joint of joints) expect(gapOf(joint)).toBeLessThan(0.02)
  fixture.step(600)
  for (const joint of joints) expect(gapOf(joint)).toBeLessThan(0.003)
  expect(tip.translation().y).toBeCloseTo(1.5, 2)
  for (const { body } of links) {
    expect(new Vector3().copy(body.linvel()).length()).toBeLessThan(0.03)
    expect(new Vector3().copy(body.angvel()).length()).toBeLessThan(0.03)
  }
})

it('unmounts a whole mixed branch when the anchor goes away and remounts it once', async () => {
  const anchor = box('Frame', [0, 1.15, 0], { size: [0.1, 2, 0.1] })
  const hinge = door({ hingeTarget: 'Frame' })
  const swivel: SceneEntityJson = { name: 'Swivel', position: [1, -0.3, 0], components: [
    { type: 'Collider', props: { size: [0.18, 1.1, 0.18] } },
    { ...BALL_LINK, props: { ...BALL_LINK.props, hingeTarget: 'Door' } },
  ] }
  const fixture = await physicsFixture([swivel, hinge, anchor], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  const { body, world } = live(fixture, 'Swivel')
  const ball = ballOf(fixture, body)
  const frame = defined(fixture.game.find('Frame'))
  world.detach(frame)
  fixture.step(1)
  expect(ball.isValid()).toBe(false)
  expect(body.isEnabled()).toBe(false)
  expect(world.raw.impulseJoints.len()).toBe(0)
  world.attach(frame)
  fixture.step(2)
  expect(world.raw.impulseJoints.len()).toBe(2)
  expect(gapOf(ballOf(fixture, body))).toBeLessThan(0.002)
})

it('uses solid contact when a return closes against a stationary character', async () => {
  const fixture = await physicsFixture([FLOOR, door({ hingeReturn: true }), walker([1.35, REST, -0.75])])
  fixture.step(1)
  const leaf = live(fixture)
  leaf.rigid.restoreState?.([65, 0])
  const character = live(fixture, 'Walker')
  const start = character.entity.position.clone()
  fixture.step(150)
  expect(character.entity.position.distanceTo(start)).toBeLessThan(0.03)
  expect(leaf.state()[0]).toBeGreaterThan(10)
  expect(leaf.state()[0]).toBeLessThan(55)
  character.entity.destroy()
  fixture.step(600)
  expect(leaf.state()[0]).toBeCloseTo(0, 0)
})
