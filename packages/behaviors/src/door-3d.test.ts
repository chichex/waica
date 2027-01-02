// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Collider, installArchetype, RigidBody, StateMachine, type SceneEntityJson, type StatValue } from '@waica/engine'
import { boxMesh, modelled, modelledFixture, ShapedModels, solidOf } from '../../engine/src/physics-3d/test-model-collider.js'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { CharacterMotor } from './character-motor.js'
import { CHARACTER_ROLE, CHARACTER_STATE_GRAPH } from './character-states.js'
import { Door } from './door.js'
import { reachArea3d } from './door-reach.js'

// Issue #201: a Door in a 3D scene blocks with its solid Collider and opens
// when the character comes within reach of it.

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: CHARACTER_ROLE } }))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const PLAYER: SceneEntityJson = {
  name: 'Player',
  position: [0, 0.9, 0],
  components: [
    { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
    { type: 'RigidBody', props: { type: 'kinematic' } },
    { type: 'CharacterMotor' },
    { type: 'StateMachine', props: { role: 'player', ...CHARACTER_STATE_GRAPH } },
  ],
}

/** A gate across the walk east: 0.4 thick, 2 tall, 4 wide. */
const gate = (props: Partial<Door>): SceneEntityJson => ({
  name: 'Gate',
  position: [3, 1, 0],
  components: [{ type: 'Collider', props: { size: [0.4, 2, 4] } }, { type: 'Door', props }],
})

async function course(door: SceneEntityJson, stats: Record<string, StatValue> = { keys: 0 }): Promise<PhysicsFixture> {
  const fixture = await physicsFixture([FLOOR, PLAYER, door], {
    components: { StateMachine, CharacterMotor, Door },
    game: { bindings: { right: ['KeyD'], left: ['KeyA'], up: ['KeyW'], down: ['KeyS'] }, stats },
  })
  fixture.step(10)
  return fixture
}

const playerX = (fixture: PhysicsFixture): number => defined(fixture.game.find('Player')).position.x

function walkEast(fixture: PhysicsFixture, frames = 120): void {
  fixture.bridge.control({ operation: 'hold', action: 'right' })
  fixture.step(frames)
  fixture.bridge.control({ operation: 'release', action: 'right' })
  fixture.step(2)
}

it('stops the character while locked and opens with the key, spending it', async () => {
  const fixture = await course(gate({ key: 'keys' }))
  const door = defined(fixture.game.find('Gate'))
  const locked = vi.fn()
  fixture.game.events.on('door-locked', locked)

  walkEast(fixture)
  expect(door.alive).toBe(true)
  expect(playerX(fixture)).toBeLessThan(3 - 0.2 - 0.4 + 0.05)
  expect(locked).toHaveBeenCalledTimes(1)

  fixture.game.stats.set('keys', 1)
  walkEast(fixture)

  expect(door.alive).toBe(false)
  expect(fixture.game.stats.get('keys')).toBe(0)
  expect(playerX(fixture)).toBeGreaterThan(3)
})

it('neither opens nor refuses while its Collider is off, and opens at a touch once on (issue #573)', async () => {
  const fixture = await course(gate({ key: 'keys' }))
  const door = defined(fixture.game.find('Gate'))
  const collider = defined(door.get(Collider))
  const locked = vi.fn()
  fixture.game.events.on('door-locked', locked)
  collider.enabled = false

  walkEast(fixture)

  expect(playerX(fixture)).toBeGreaterThan(3.5)
  expect(door.alive).toBe(true)
  expect(locked).not.toHaveBeenCalled()
  fixture.game.stats.set('keys', 1)
  collider.enabled = true
  fixture.bridge.control({ operation: 'hold', action: 'left' })
  fixture.step(120)
  expect(door.alive).toBe(false)
})

it('holds a CharacterMotor still and off the ground while its Collider is off (issue #573)', async () => {
  const fixture = await course(gate({}))
  const player = defined(fixture.game.find('Player'))
  const collider = defined(player.get(Collider))
  collider.enabled = false
  const before = player.position.toArray()

  walkEast(fixture, 30)

  expect(player.position.toArray()).toEqual(before)
  expect(defined(player.get(RigidBody)).grounded).toBe(false)
  collider.enabled = true
  walkEast(fixture, 30)
  expect(playerX(fixture)).toBeGreaterThan(before[0] + 0.5)
})

it('opens on plain contact with reach 0: the character pushed against its Collider touches it', async () => {
  const fixture = await course(gate({ key: 'keys', reach: 0 }), { keys: 1 })
  const door = defined(fixture.game.find('Gate'))
  walkEast(fixture)
  expect(door.alive).toBe(false)
})

it('reaches around its Collider as placed: offset, scale and yaw', async () => {
  const fixture = await course({
    name: 'Gate',
    position: [3, 1, 0],
    rotation: [0, 90, 0],
    scale: [2, 1, 1],
    components: [{ type: 'Collider', props: { size: [2, 2, 0.4], offset: [0, 0, 1] } }, { type: 'Door' }],
  })
  const area = defined(reachArea3d(defined(fixture.game.find('Gate')), 0.25))

  expect(area).toMatchObject({ shape: 'box', colliders: 'all' })
  expect(area.shape === 'box' ? area.yaw : null).toBeCloseTo(90, 6)
  // The offset's local +z turns to world +x; the scale doubles the local x
  // extent. Each side grows by the reach plus the 0.02 contact gap.
  expect(area.center.x).toBeCloseTo(4, 6)
  expect(area.center.z).toBeCloseTo(0, 6)
  const size = area.shape === 'box' ? area.size : null
  expect(size).toEqual({ x: expect.closeTo(4.54, 6) as number, y: expect.closeTo(2.54, 6) as number, z: expect.closeTo(0.94, 6) as number })
})

it('reaches around a cylinder, and around the box of the Model a hull takes its shape from (issue #466)', async () => {
  const models = new ShapedModels({ '/gate.glb': () => [boxMesh([2, 3, 0.4], [1, 1.5, 0])] })
  const drum = solidOf('cylinder', { name: 'Drum', position: [0, 0, 0], size: [2, 3, 2] })
  const gate = modelled('Gate', '/gate.glb', { shape: 'hull', position: [3, 0, 0] })
  const { game } = await modelledFixture([{ ...drum, scale: [1, 1, 2] }, { ...gate, rotation: [0, 90, 0] }], { models })
  const near = (value: number): number => expect.closeTo(value, 5) as number

  // The scale widens a cylinder by the larger of x and z, as the engine does.
  expect(reachArea3d(defined(game.find('Drum')), 0)).toMatchObject({ center: { x: 0, y: 0, z: 0 }, size: { x: near(4.04), y: near(3.04), z: near(4.04) } })
  // The file's box is centred at (1, 1.5, 0), which a yaw of 90 degrees turns to world -z.
  expect(reachArea3d(defined(game.find('Gate')), 0)).toMatchObject({ center: { x: near(3), y: near(1.5), z: near(-1) }, size: { x: near(2.04), y: near(3.04), z: near(0.44) } })
})

it('reaches around every shape of a Collider that has several, wherever its own is (issue #472)', async () => {
  const near = (value: number): number => expect.closeTo(value, 5) as number
  const door = (props: Record<string, unknown>, place = {}): SceneEntityJson => ({ name: 'Gate', components: [{ type: 'Collider', props }], ...place })
  const reached = async (entity: SceneEntityJson) => reachArea3d(defined((await physicsFixture([entity])).game.find('Gate')), 0)
  const panel = { size: [1, 2, 0.2] }

  // From x = -0.5 to 2 and from y = -1 to 1.5, turned a quarter: its +x is the world's -z.
  expect(await reached(door({ ...panel, shapes: [{ size: [1, 2, 0.2], offset: [1.5, 0.5, 0] }] }, { position: [3, 1, 0], rotation: [0, 90, 0] }))).toMatchObject({
    center: { x: near(3), y: near(1.25), z: near(-0.75) },
    size: { x: near(2.54), y: near(2.54), z: near(0.24) },
  })
  // A turned shape counts by the box around it, at the scale of its own axes.
  expect(await reached(door({ ...panel, shapes: [{ shape: 'cylinder', radius: 0.1, height: 3, rotation: [0, 0, 90] }] }, { scale: [1, 2, 1] }))).toMatchObject({
    center: { x: near(0), y: near(0), z: near(0) },
    size: { x: near(6.04), y: near(4.04), z: near(0.24) },
  })
})

it('reaches around a hull and its extra shapes (issue #472)', async () => {
  const models = new ShapedModels({ '/gate.glb': () => [boxMesh([2, 3, 0.4], [1, 1.5, 0])] })
  const { game } = await modelledFixture([modelled('Gate', '/gate.glb', { shape: 'hull', shapes: [{ shape: 'sphere', radius: 0.5, offset: [3, 1, 0] }] })], { models })

  // The hull goes from x = 0 to 2 and the ball from 2.5 to 3.5.
  const area = defined(reachArea3d(defined(game.find('Gate')), 0))
  expect(area.center.x).toBeCloseTo(1.75, 5)
  expect(area.shape === 'box' ? area.size.x : null).toBeCloseTo(3.54, 5)
})

it.each([
  // Its radius takes the larger of x and z, and y only its height.
  ['capsule', { x: 4.04, y: 12.04, z: 4.04 }],
  // Its radius takes the largest of the three.
  ['sphere', { x: 6.04, y: 6.04, z: 6.04 }],
] as const)('reaches around a %s as round as the engine builds it (issue #472)', async (shape, { x, y, z }) => {
  const near = (value: number): number => expect.closeTo(value, 5) as number
  const { game } = await physicsFixture([{ name: 'Post', scale: [1, 3, 2], components: [{ type: 'Collider', props: { shape, radius: 1, height: 4 } }] }])

  expect(reachArea3d(defined(game.find('Post')), 0)).toMatchObject({ size: { x: near(x), y: near(y), z: near(z) } })
})

it('reaches no one while the Model its Collider takes its shape from loads (issue #466)', async () => {
  const models = new ShapedModels()
  models.hold('/gate.glb')
  const { game } = await modelledFixture([modelled('Gate', '/gate.glb', { shape: 'hull' })], { models, settle: false })

  expect(reachArea3d(defined(game.find('Gate')), 0.25)).toBeNull()
})

it.each([[null], [5], [{ x: 0, y: 1, z: 0 }]])('does not throw for an offset that is %j, which gives the door no body (issue #472)', async (offset) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const models = new ShapedModels({ '/gate.glb': () => [boxMesh([2, 3, 0.4])] })
  const box: SceneEntityJson = { name: 'Box', components: [{ type: 'Collider', props: { offset } }, { type: 'Door' }] }
  const fixture = await modelledFixture([box, modelled('Hull', '/gate.glb', { shape: 'hull', offset, extra: [{ type: 'Door' }] })], { models, components: { Door } })

  expect(reachArea3d(defined(fixture.game.find('Box')), 0.25)).toBeNull()
  expect(() => reachArea3d(defined(fixture.game.find('Hull')), 0.25)).not.toThrow()
  fixture.step(2)
  expect(fixture.game.entities.map(({ name }) => name)).toEqual(['Box', 'Hull'])
})

it('reaches no one without a solid Collider: a sensor blocks nothing', async () => {
  const fixture = await course({ name: 'Gate', position: [3, 1, 0], components: [{ type: 'Collider', props: { sensor: true } }] })
  expect(reachArea3d(defined(fixture.game.find('Gate')), 0.25)).toBeNull()
})

it('stays shut with nobody in reach', async () => {
  const fixture = await course(gate({}))
  fixture.step(60)
  expect(defined(fixture.game.find('Gate')).alive).toBe(true)
})

it('warns that trigger:"interact" works only in 2D scenes', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const fixture = await course(gate({ trigger: 'interact' }))
  fixture.step(1)
  expect(warn.mock.calls).toEqual([
    ['[waica] Door on "Gate" has trigger:"interact", which only the top-down and isometric players use, in 2D scenes; it will never open. Use trigger:"touch".'],
  ])
})
