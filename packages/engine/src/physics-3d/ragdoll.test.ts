// @vitest-environment happy-dom
import { Bone, Group, Quaternion, Vector3 } from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component, type BodyContact } from '../component.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, worldOf } from '../test-physics-3d.js'
import { bonesOf, heldFiles, rigBytes, rigEntity, rigGame, step } from '../test-rig.js'
import { defined } from '../test-support.js'
import { spawnFromJson, type SceneEntityJson, type SceneRegistry } from '../scene.js'
import { assemblyOf, CAPSULE, expectCounts, expectTied, heroOf, KNIGHT, knightFixture, pointOf, RAGDOLL_CLASSES, WALK_BODY } from './test-ragdolls.js'
import { Collider } from '../components/collider.js'
import { Ragdoll } from '../components/ragdoll.js'
import { RigidBody } from '../components/rigid-body.js'

use3dTestEnvironment()
afterEach(() => vi.unstubAllGlobals())

it('falls with the stock Knight rig, follows its reference bone and stands where it fell', async () => {
  const { game, hero, animator, ragdoll, walking, step } = await knightFixture()
  step(1)
  const wrist = defined(bonesOf(hero).find(({ name }) => name === 'wristl'))
  const local = wrist.position.clone()
  const paused = animator.inspectState().time
  expect(ragdoll.goLimp()).toBe(true)
  const assembly = assemblyOf(game)
  expectCounts(game, 12, 10)
  expect(assembly.limbs.map(({ record }) => record.body.mass())).toEqual(Array<number>(11).fill(1))
  expect(worldOf(game).recordOf(hero)).toBeUndefined()
  worldOf(game).attach(hero)
  expectCounts(game, 12, 10)
  walking.desiredVelocity = { x: 50, z: 0 }
  walking.displace({ x: 50, z: 0 })
  step(360)
  expectTied(assembly)
  expect(assembly.limbs.every(({ record }) => new Vector3().copy(record.body.linvel()).length() < 0.12)).toBe(true)
  expect(Math.abs(hero.position.x)).toBeLessThan(2)
  expect(hero.position.distanceTo(pointOf(assembly.root).sub(assembly.offset))).toBeLessThan(1e-6)
  expect(pointOf(assembly.root).y).toBeGreaterThan(0)
  expect(pointOf(assembly.root).y).toBeLessThan(0.8)
  expect(wrist.position.toArray()).toEqual(local.toArray())
  const groundX = hero.position.x
  expect(ragdoll.recover()).toBe(true)
  expect(hero.position.x).toBeCloseTo(groundX, 4)
  expect(hero.position.y).toBeCloseTo(0.02, 3)
  expect(walking.grounded).toBe(true)
  expect(animator.inspectState().time).toBe(paused)
  expectCounts(game, 2, 0)
})

const LEDGE: SceneEntityJson = {
  name: 'Ledge', position: [-3, 1.75, 0], components: [{ type: 'Collider', props: { size: [4, 0.5, 6] } }],
}
const RAMP: SceneEntityJson = {
  name: 'Ramp', position: [1.5, 0.6, 0], rotation: [0, 0, -12], components: [{ type: 'Collider', props: { size: [5, 0.5, 6] } }],
}

it('falls over a ledge onto a walkable slope and recovers on the terrain, not on its own limb', async () => {
  const { game, hero, ragdoll, walking, step } = await knightFixture([LEDGE, RAMP, { ...KNIGHT, position: [-1.35, 2.02, 0] }])
  step(1)
  expect(walking.grounded).toBe(true)
  expect(ragdoll.goLimp()).toBe(true)
  const assembly = assemblyOf(game)
  for (const { record } of assembly.limbs) record.body.setLinvel({ x: 2.6, y: 0, z: 0 }, true)
  step(130)
  expectTied(assembly, 0.045)
  expect(hero.position.x).toBeGreaterThan(-0.7)
  const root = pointOf(assembly.root)
  expect(root.y).toBeLessThan(2)
  const limb = defined(assembly.limbs.find(({ bone }) => bone.name === 'lowerlegl'))
  const from = { x: hero.position.x, y: root.y + 0.02, z: hero.position.z }
  const hit = game.query.ray(from, { x: 0, y: -1, z: 0 }, 3, { where: (entity) => entity.name === 'Ramp' })
  const onRamp = defined(hit).point.y
  // Set a different limb directly between the support probe and the ramp.
  limb.record.body.setTranslation({ ...from, y: (root.y + onRamp) / 2 }, true)
  expect(ragdoll.recover()).toBe(true)
  expect(hero.position.y).toBeGreaterThan(onRamp)
  expect(hero.position.y).toBeLessThan(onRamp + 0.08)
  expect(walking.grounded).toBe(true)
})

it('recovers above a step under the edge of the upright capsule even when the centre ray misses it', async () => {
  const { game, hero, ragdoll, walking, step } = await knightFixture()
  expect(ragdoll.goLimp()).toBe(true)
  step(180)
  const root = pointOf(assemblyOf(game).root)
  const top = Math.min(0.25, root.y - 0.05)
  expect(top).toBeGreaterThan(0.08)
  const x = hero.position.x
  const edge = game.spawn('Step')
  edge.position.set(x + 0.56, top / 2, hero.position.z)
  edge.add(Collider, { size: [1, top, 4] })
  expect(ragdoll.recover()).toBe(true)
  expect(hero.position.x).toBeCloseTo(x, 4)
  expect(hero.position.y).toBeGreaterThan(top - 0.01)
  expect(hero.position.y).toBeLessThan(top + 0.04)
  expect(walking.grounded).toBe(true)
})

const LEG_FIRST = ['lowerleg.l', 'hips', 'head'].map((bone) => ({ bone, ...CAPSULE }))

function withBones(bones: unknown): SceneEntityJson {
  return { ...KNIGHT, components: [...defined(KNIGHT.components).filter(({ type }) => type !== 'Ragdoll'), { type: 'Ragdoll', props: { bones } }] }
}

it('writes a child listed before its ancestor onto its body, through skipped intermediate bones', async () => {
  const { game, ragdoll, step } = await knightFixture([FLOOR, withBones(LEG_FIRST)])
  expect(ragdoll.goLimp()).toBe(true)
  step(43)
  const assembly = assemblyOf(game)
  expectTied(assembly)
  expect(assembly.limbs.map(({ bone }) => bone.name)).toEqual(['lowerlegl', 'hips', 'head'])
  for (const limb of assembly.limbs) {
    const q = limb.record.body.rotation()
    const rotation = new Quaternion(q.x, q.y, q.z, q.w).multiply(limb.boneTurn).normalize()
    expect(limb.bone.getWorldPosition(new Vector3()).distanceTo(pointOf(limb))).toBeLessThan(1e-5)
    expect(limb.bone.getWorldQuaternion(new Quaternion()).normalize().angleTo(rotation)).toBeLessThan(1e-4)
  }
})

it('only walks the shared deep branch for the two chosen bones', async () => {
  const { game, hero, ragdoll } = await knightFixture([FLOOR, withBones(['hips', 'chest'].map((bone) => ({ bone, ...CAPSULE })))])
  const bones = bonesOf(hero)
  const hips = defined(bones.find(({ name }) => name === 'hips'))
  const parent = defined(hips.parent)
  const branch = new Group()
  parent.add(branch)
  let tip = branch
  for (let i = 0; i < 256; i += 1) {
    const next = new Group()
    tip.add(next)
    tip = next
  }
  tip.add(hips)
  for (let i = 0; i < 256; i += 1) {
    const unselected = new Bone()
    tip.add(unselected)
    bones.push(unselected)
  }
  const readParent = vi.fn(() => parent)
  Object.defineProperty(branch, 'parent', { configurable: true, get: readParent })
  try {
    expect(ragdoll.goLimp()).toBe(true)
    expectCounts(game, 3, 1)
    expect(readParent.mock.calls.length).toBeLessThan(20)
  } finally {
    Object.defineProperty(branch, 'parent', { configurable: true, writable: true, value: parent })
  }
})

it('gives each scene instance its own prefab bone list and capsule descriptors', async () => {
  const { game, registry } = await knightFixture()
  const bones = ['hips', 'chest'].map((bone) => ({ bone, ...CAPSULE }))
  const prefab = 'characters/doll'
  const sceneRegistry: SceneRegistry = {
    ...registry,
    prefabs: { [prefab]: { waicaPrefab: 1, type: 'character', components: [{ type: 'Ragdoll', props: { bones } }] } },
  }
  const first = defined(spawnFromJson(game, { name: 'First', prefab }, sceneRegistry).get(Ragdoll))
  const second = defined(spawnFromJson(game, { name: 'Second', prefab }, sceneRegistry).get(Ragdoll))
  expect(first.bones).not.toBe(second.bones)
  Object.assign(defined(first.bones[0]), { radius: 0.2 })
  expect(second.bones[0]?.radius).toBe(CAPSULE.radius)
  expect(bones[0]?.radius).toBe(CAPSULE.radius)
})

const BAD_LISTS = [
  ['missing', ['hips', 'absent']],
  ['duplicate alias', ['hips', 'lowerleg.l', 'lowerlegl']],
  ['unrelated roots', ['lowerleg.l', 'head']],
  ['single bone', ['hips']],
] as const

it.each(BAD_LISTS)('refuses a %s list without changing the body or pausing the mixer', async (_, names) => {
  const bones = names.map((bone) => ({ bone, ...CAPSULE }))
  const { game, hero, animator, ragdoll, step } = await knightFixture([FLOOR, withBones(bones)])
  step(1)
  const old = worldOf(game).recordOf(hero)
  const pose = animator.inspectState()
  expect(ragdoll.goLimp()).toBe(false)
  expect(worldOf(game).recordOf(hero)).toBe(old)
  expect(animator.inspectState()).toEqual(pose)
  expectCounts(game, 2, 0)
  step(1)
  expect(animator.inspectState().time).toBeGreaterThan(pose.time)
})

it.each(['size', 'mass', 'ambiguous'] as const)('refuses an invalid %s without mounting any member', async (invalid) => {
  const { game, hero, walking, animator, ragdoll, step } = await knightFixture()
  step(1)
  if (invalid === 'size') hero.scale.setScalar(1e20)
  if (invalid === 'mass') walking.mass = 0.001
  if (invalid === 'ambiguous') defined(bonesOf(hero)[0]).userData.name = 'hips'
  const old = worldOf(game).recordOf(hero)
  const pose = animator.inspectState()
  expect(ragdoll.goLimp()).toBe(false)
  expect(worldOf(game).recordOf(hero)).toBe(old)
  expect(animator.inspectState()).toEqual(pose)
  expectCounts(game, 2, 0)
})

it('rolls back pending limbs and joints if physics refuses a joint during mounting', async () => {
  const { game, hero, animator, ragdoll, step } = await knightFixture()
  step(1)
  const world = worldOf(game)
  const walking = world.recordOf(hero)
  const before = animator.inspectState()
  const create = world.raw.createImpulseJoint.bind(world.raw)
  const request = vi.spyOn(world.raw, 'createImpulseJoint')
    .mockImplementationOnce(create)
    .mockImplementationOnce(() => { throw new Error('test joint rejection') })
  expect(ragdoll.goLimp()).toBe(false)
  request.mockRestore()
  expect(world.recordOf(hero)).toBe(walking)
  expect(animator.inspectState()).toEqual(before)
  expectCounts(game, 2, 0)
  expect(ragdoll.goLimp()).toBe(true)
  expectCounts(game, 12, 10)
})

it.each(['entity', 'Animator', 'Ragdoll', 'Animator splice', 'Ragdoll splice'] as const)('cleans up when removing %s', async (removed) => {
  const { game, hero, animator, ragdoll, step } = await knightFixture()
  expect(ragdoll.goLimp()).toBe(true)
  step(2)
  if (removed === 'entity') hero.destroy()
  else {
    const component = removed.startsWith('Animator') ? animator : ragdoll
    if (!removed.endsWith('splice')) component.onDestroy()
    hero.components.splice(hero.components.indexOf(component), 1)
  }
  step(1)
  expect(ragdoll.limp).toBe(false)
  expectCounts(game, removed === 'entity' ? 1 : 2, 0)
})

const BODY_REMOVALS = [[Collider, 'hook'], [RigidBody, 'hook'], [Collider, 'splice'], [RigidBody, 'splice']] as const

it.each(BODY_REMOVALS)('releases all limbs and resumes animation when %s is removed via %s', async (part, method) => {
  const { game, hero, animator, ragdoll, step } = await knightFixture()
  step(1)
  const component = defined(hero.components.find((entry) => entry instanceof part))
  expect(ragdoll.goLimp()).toBe(true)
  if (method === 'hook') component.onDestroy?.()
  hero.components.splice(hero.components.indexOf(component), 1)
  if (method === 'hook') expect(ragdoll.limp).toBe(false)
  step(1)
  expect(ragdoll.limp).toBe(false)
  expectCounts(game, 1, 0)
  const time = animator.inspectState().time
  step(1)
  expect(animator.inspectState().time).toBeGreaterThan(time)
})

async function rigWithLoadingClips() {
  const extra = '/late.glb'
  const held = heldFiles({ [extra]: rigBytes() })
  const components = [...defined(rigEntity('Small', { initialClip: 'walk', layers: { left: { bones: ['leg.L'], clip: 'idle' } } }).components), ...WALK_BODY]
  const game = await rigGame([FLOOR, { name: 'Small', position: [0, 2, 0], components }], { files: held.files, components: { Collider, RigidBody, ...RAGDOLL_CLASSES } })
  await game.assets.ready()
  const hero = defined(game.find('Small'))
  hero.add(Ragdoll, { bones: ['root', 'leg.L', 'leg.R'].map((bone) => ({ bone, ...CAPSULE })) })
  return { game, ...heroOf(game, 'Small'), settle: () => held.settle(game, extra), extra }
}

it('ignores clip and layer requests and a pending file replacement, then resumes the same mix and untracked locals', async () => {
  const { game, hero, animator, ragdoll, settle, extra } = await rigWithLoadingClips()
  step(game, 6)
  const [root, left] = bonesOf(hero)
  defined(root).position.z = 0.3
  defined(left).position.z = 0.2
  const before = animator.inspectState()
  animator.animationFiles = [extra]
  animator.play('jump')
  expect(ragdoll.goLimp()).toBe(true)
  animator.play('idle')
  animator.stopLayer('left')
  await settle()
  step(game, 20)
  expect(animator.inspectState().time).toBe(before.time)
  expect(ragdoll.recover()).toBe(true)
  expect(animator.inspectState()).toMatchObject({ current: before.current, time: before.time, layers: before.layers, playing: true })
  expect(defined(root).position.z).toBeCloseTo(0.3)
  expect(defined(left).position.z).toBeCloseTo(0.2)
  step(game, 2)
  expect(animator.inspectState().time).toBeGreaterThan(before.time)
})

class Touches extends Component {
  static override componentName = 'Touches'
  readonly contacts: BodyContact[] = []

  override onBodyContact(contact: BodyContact): void {
    this.contacts.push(contact)
  }
}

it('reports one contact to another character even when multiple capsules touch it in the same step', async () => {
  const witness = { name: 'Witness', position: [0, 2.8, 0.3] as [number, number, number], components: [...WALK_BODY, { type: 'Touches' }] }
  const { game, hero, ragdoll, step } = await knightFixture([FLOOR, KNIGHT, witness], { components: { Touches } })
  expect(ragdoll.goLimp()).toBe(true)
  step(1)
  const hired = defined(game.find('Witness'))
  const contacts = defined(hired.get(Touches)).contacts
  const world = worldOf(game)
  const body = defined(world.recordOf(hired))
  let limbs = 0
  world.raw.contactPairsWith(body.shape, (shape) => {
    if (world.recordOfCollider(shape.handle)?.entity !== hero) return
    let touching = false
    world.raw.contactPair(body.shape, shape, (manifold) => { if (manifold.numSolverContacts() > 0) touching = true })
    if (touching) limbs += 1
  })
  expect(limbs).toBeGreaterThan(1)
  expect(contacts.map(({ other }) => other.name)).toEqual(['Knight'])
})
