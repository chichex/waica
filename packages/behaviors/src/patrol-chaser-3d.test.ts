// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Collider, Component, componentSpaceOf, installArchetype, RigidBody, StateMachine, type SceneComponentJson, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { md5 } from '../../engine/src/test-md5.js'
import { Chaser } from './chaser.js'
import { Health } from './health.js'
import { Patrol, PATROLLER_ROLE, PATROLLER_STATE_GRAPH } from './patrol.js'

// Issue #181 CA-19: Patrol and Chaser in a 3D scene, through the kinematic body.

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} } } }))

/** Steps the entity's Patrol or Chaser every Simulation Step, as their roles' states do. */
class Driver extends Component {
  static override componentName = 'Driver'
  override onUpdate(dt: number): void {
    this.entity.get(Patrol)?.step(dt)
    this.entity.get(Chaser)?.step(dt)
  }
}

function walker(name: string, at: [number, number], driver: SceneComponentJson): SceneEntityJson {
  return {
    name,
    position: [at[0], 0.9, at[1]],
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
      driver,
      { type: 'Driver' },
    ],
  }
}

/** A player by role, which is how Chaser finds its prey. */
const prey = (at: [number, number]): SceneEntityJson => ({
  name: 'Player',
  position: [at[0], 0.9, at[1]],
  components: [{ type: 'StateMachine', props: { role: 'player', states: { idle: {} } } }],
})

async function arena(entities: SceneEntityJson[]): Promise<PhysicsFixture> {
  const fixture = await physicsFixture([FLOOR, ...entities], { components: { Patrol, Chaser, Driver, StateMachine, Health } })
  fixture.step(1)
  return fixture
}

/** The x and z of `name` after each of `frames` steps. */
function track(fixture: PhysicsFixture, name: string, frames: number): Array<{ x: number; z: number }> {
  const entity = defined(fixture.game.find(name))
  const seen: Array<{ x: number; z: number }> = []
  for (let frame = 0; frame < frames; frame += 1) {
    fixture.step(1)
    seen.push({ x: entity.position.x, z: entity.position.z })
  }
  return seen
}

async function walkDigest(type: 'Chaser' | 'Patrol', props: Record<string, unknown> = {}, others: SceneEntityJson[] = []): Promise<string> {
  const fixture = await arena([walker('Walker', [0, 0], { type, props }), ...others])
  const entity = defined(fixture.game.find('Walker'))
  const body = defined(entity.get(RigidBody))
  const steps = Array.from({ length: 135 }, () => {
    fixture.step(1)
    const { x, y, z } = entity.position
    const ask = body.desiredVelocity
    return [x, y, z, ask.x, ask.z, entity.node.rotation.y].join(',')
  })
  return md5(steps.join(';'))
}

// Exact positions, asks and yaw, captured on the base before steering was added.
it.each([undefined, false, true])('replays the original 3D walk when alone (avoidMovers: %s)', async (avoidMovers) => {
  const props = avoidMovers === undefined ? {} : { avoidMovers }
  expect(await walkDigest('Chaser', props, [prey([3, 4])])).toBe('fdf61c4fe8a8fae14a577353703b7ce7')
  expect(await walkDigest('Patrol', props)).toBe('0236ee3ac9a4561797825cbdfd55c56a')
})

it.each([false, 'false'])('replays the original walk into an opted-in blocker (avoidMovers: %s)', async (avoidMovers) => {
  const others = [walker('Sentry', [1.5, 0], { type: 'Patrol', props: { speed: 0, avoidMovers: true } })]
  expect(await walkDigest('Patrol', { avoidMovers }, others)).toBe('4d961038736d96e8844f895238b8efb5')
})

it('does not treat a mover with a string "false" JSON override as a neighbor', async () => {
  const others = [walker('Sentry', [1.5, 0], { type: 'Patrol', props: { speed: 0, avoidMovers: 'false' } })]
  expect(await walkDigest('Patrol', { avoidMovers: true }, others)).toBe('4d961038736d96e8844f895238b8efb5')
})

it('runs in both spaces: Patrol and Chaser carry no space marker (CA-19)', () => {
  expect(componentSpaceOf(Patrol)).toBe('both')
  expect(componentSpaceOf(Chaser)).toBe('both')
})

it('paces a horizontal Patrol on x between origin ± distance through desired velocity, turning its yaw (CA-19)', async () => {
  const fixture = await arena([walker('Rat', [1, 0], { type: 'Patrol', props: { axis: 'horizontal', distance: 2, speed: 4 } })])
  const rat = defined(fixture.game.find('Rat'))

  // A cycle and a half: out to 3, back to -1 and halfway out again, mid-walk.
  const seen = track(fixture, 'Rat', 135)

  const xs = seen.map(({ x }) => x)
  expect(Math.max(...xs)).toBeGreaterThan(3 - 0.1)
  expect(Math.max(...xs)).toBeLessThan(3 + 0.1)
  expect(Math.min(...xs)).toBeLessThan(-1 + 0.1)
  expect(Math.min(...xs)).toBeGreaterThan(-1 - 0.1)
  expect(seen.every(({ z }) => Math.abs(z) < 1e-3)).toBe(true)
  const body = defined(rat.get(RigidBody))
  expect(Math.abs(body.desiredVelocity.x)).toBeCloseTo(4, 6)
  expect(Math.abs(rat.node.rotation.y)).toBeCloseTo(Math.PI / 2, 2)
})

it('maps a vertical Patrol to z, never y (CA-19)', async () => {
  const fixture = await arena([walker('Bat', [0, 0], { type: 'Patrol', props: { axis: 'vertical', distance: 1.5, speed: 3 } })])

  const seen = track(fixture, 'Bat', 120)

  expect(Math.max(...seen.map(({ z }) => z))).toBeGreaterThan(1.4)
  expect(Math.min(...seen.map(({ z }) => z))).toBeLessThan(-1.4)
  expect(seen.every(({ x }) => Math.abs(x) < 1e-3)).toBe(true)
  expect(defined(fixture.game.find('Bat')).position.y).toBeCloseTo(0.9, 1)
})

it('walks a Chaser straight at the player on xz when it is inside range, whatever its mode (CA-19)', async () => {
  const fixture = await arena([walker('Ghoul', [0, 0], { type: 'Chaser', props: { mode: 'ghost', range: 6, speed: 3 } }), prey([3, 4])])

  const seen = track(fixture, 'Ghoul', 30)

  const end = defined(seen.at(-1))
  expect(Math.hypot(end.x, end.z)).toBeCloseTo(1.5, 1)
  expect(end.z / end.x).toBeCloseTo(4 / 3, 2)
  expect(defined(fixture.game.find('Ghoul')).position.y).toBeCloseTo(0.9, 1)
})

it('stands still while the player is out of range (CA-19)', async () => {
  const fixture = await arena([walker('Ghoul', [0, 0], { type: 'Chaser', props: { range: 4 } }), prey([4, 4])])

  const seen = track(fixture, 'Ghoul', 30)

  expect(seen.every(({ x, z }) => Math.abs(x) < 1e-3 && Math.abs(z) < 1e-3)).toBe(true)
})

it('walks a Chaser around a wall between it and the player, which only stopped it before issue #208 (CA-19)', async () => {
  const wall: SceneEntityJson = { name: 'Wall', position: [0, 1, 2], components: [{ type: 'Collider', props: { size: [6, 2, 0.2] } }] }
  const fixture = await arena([walker('Ghoul', [0, 0], { type: 'Chaser', props: { range: 10, speed: 4 } }), prey([0, 5]), wall])

  const seen = track(fixture, 'Ghoul', 180)

  // Past the wall's end (x ±3 plus the body) and on to the player on its far side.
  expect(Math.max(...seen.map(({ x }) => Math.abs(x)))).toBeGreaterThan(3 + 0.4)
  const end = defined(seen.at(-1))
  expect(Math.hypot(end.x, end.z - 5)).toBeLessThan(1)
})

it.each([
  ['Patrol', { axis: 'horizontal', distance: 3, speed: 4 }],
  ['Chaser', { range: 10, speed: 3 }],
])('keeps updating a %s with its Collider off, which stays where it is and walks again once on (issue #573)', async (type, props) => {
  const fixture = await arena([walker('Rat', [0, 0], { type, props }), prey([5, 0])])
  const rat = defined(fixture.game.find('Rat'))
  const collider = defined(rat.get(Collider))
  collider.enabled = false
  const { x, z } = rat.position

  const off = track(fixture, 'Rat', 30)

  expect(off.every((at) => at.x === x && at.z === z)).toBe(true)
  expect(defined(rat.get(RigidBody)).grounded).toBe(false)
  collider.enabled = true
  const end = defined(track(fixture, 'Rat', 30).at(-1))
  expect(Math.hypot(end.x - x, end.z - z)).toBeGreaterThan(0.5)
})

it('plans through a wall whose Collider is turned off, and around it again once on (issue #573)', async () => {
  const wall: SceneEntityJson = { name: 'Wall', position: [0, 1, 2], components: [{ type: 'Collider', props: { size: [6, 2, 0.2] } }] }
  const fixture = await arena([walker('Ghoul', [0, 0], { type: 'Chaser', props: { range: 10, speed: 1.5 } }), prey([0, 5]), wall])
  const body = defined(defined(fixture.game.find('Ghoul')).get(RigidBody))
  const collider = defined(defined(fixture.game.find('Wall')).get(Collider))
  fixture.step(16)
  expect(Math.abs(body.desiredVelocity.x)).toBeGreaterThan(0.5)

  collider.enabled = false
  fixture.step(20)
  expect(Math.abs(body.desiredVelocity.x)).toBeLessThan(0.3)
  expect(body.desiredVelocity.z).toBeGreaterThan(1)

  collider.enabled = true
  fixture.step(20)
  expect(Math.abs(body.desiredVelocity.x)).toBeGreaterThan(0.5)
})

it('turns a Patrol around when a body blocks its rail before the end (CA-19)', async () => {
  const sentry: SceneEntityJson = {
    name: 'Sentry',
    position: [1.5, 0.9, 0],
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
    ],
  }
  const fixture = await arena([walker('Rat', [0, 0], { type: 'Patrol', props: { axis: 'horizontal', distance: 3, speed: 4 } }), sentry])

  const xs = track(fixture, 'Rat', 150).map(({ x }) => x)

  // A body is not level: the Route walks at it, the controller stops the Patrol there and it turns around.
  expect(Math.max(...xs)).toBeLessThan(1.5 - 0.8 + 0.05)
  expect(Math.min(...xs)).toBeLessThan(-3 + 0.1)
})

it('stands the patroller role still in 3D while it flinches and while it dies (CA-19)', async () => {
  installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} }, patroller: PATROLLER_ROLE } })
  const rat: SceneEntityJson = {
    name: 'Rat',
    position: [0, 0.9, 0],
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
      { type: 'Patrol', props: { axis: 'horizontal', distance: 3, speed: 4 } },
      { type: 'Health', props: { max: 3 } },
      { type: 'StateMachine', props: { role: 'patroller', ...PATROLLER_STATE_GRAPH } },
    ],
  }
  const fixture = await arena([rat])
  fixture.step(10)
  const entity = defined(fixture.game.find('Rat'))
  const body = defined(entity.get(RigidBody))
  expect(Math.abs(body.desiredVelocity.x)).toBeCloseTo(4, 6)

  defined(entity.get(Health)).damage(1)
  fixture.step(2)
  expect(defined(entity.get(StateMachine)).current).toBe('hurt')
  expect(body.desiredVelocity).toEqual({ x: 0, z: 0 })

  fixture.step(30)
  defined(entity.get(Health)).damage(Number.POSITIVE_INFINITY)
  fixture.step(2)
  expect(defined(entity.get(StateMachine)).current).toBe('dead')
  expect(body.desiredVelocity).toEqual({ x: 0, z: 0 })
})
