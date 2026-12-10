// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, StateMachine, type Entity, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { CharacterMotor } from './character-motor.js'
import { CHARACTER_ROLE, CHARACTER_STATE_GRAPH } from './character-states.js'
import { Health } from './health.js'
import { Projectile } from './projectile.js'
import { Shooter } from './shooter.js'

// Issue #201: in a 3D scene a Projectile flies on its own, stops at the first
// solid Collider along its path and hurts it when the shooter's Collider
// mask names its layer; a Shooter aims from its Collider's centre.

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: CHARACTER_ROLE } }))
afterEach(() => {
  vi.unstubAllGlobals()
})

/** A body at `x` on the walk east, 2 tall, on `layer`, with 3 health. */
const body = (name: string, x: number, layer: string): SceneEntityJson => ({
  name,
  position: [x, 1, 0],
  components: [
    { type: 'Collider', props: { size: [0.4, 2, 2], layer } },
    { type: 'Health', props: { max: 3 } },
  ],
})

/** An archer at the origin whose Collider mask names `enemy`, and a bolt in front of it, flying 12 units per second. */
const ARCHER: SceneEntityJson = {
  name: 'Archer',
  position: [0, 1, 0],
  components: [{ type: 'Collider', props: { size: [0.6, 2, 0.6], collidesWith: ['enemy'] } }],
}
const BOLT_PROJECTILE = { type: 'Projectile', props: { speed: 12, range: 20 } }
const BOLT: SceneEntityJson = { name: 'Bolt', position: [0.5, 1, 0], components: [BOLT_PROJECTILE] }

async function course(entities: SceneEntityJson[]): Promise<PhysicsFixture> {
  const fixture = await physicsFixture([FLOOR, ...entities], {
    components: { StateMachine, CharacterMotor, Health, Projectile, Shooter },
  })
  fixture.registry.prefabs = { 'objects/bolt': { waicaPrefab: 1, type: 'object', components: [BOLT_PROJECTILE] } }
  return fixture
}

/** Launches the bolt east from the archer and lets it fly for a second. */
function loose(fixture: PhysicsFixture): Entity {
  const bolt = defined(fixture.game.find('Bolt'))
  defined(bolt.get(Projectile)).launch({ x: 1, y: 0, z: 0 }, defined(fixture.game.find('Archer')))
  fixture.step(60)
  return bolt
}

it('stops at the first solid Collider along its path and hurts it when the shooter mask names its layer', async () => {
  const fixture = await course([ARCHER, BOLT, body('Skeleton', 3, 'enemy'), body('Skeleton-2', 5, 'enemy')])
  const bolt = loose(fixture)
  expect(bolt.alive).toBe(false)
  expect(bolt.position.x).toBeCloseTo(2.8, 3)
  expect(defined(fixture.game.find('Skeleton')).get(Health)?.current).toBe(2)
  expect(defined(fixture.game.find('Skeleton-2')).get(Health)?.current).toBe(3)
})

it('stops at a body the shooter mask does not name without hurting it', async () => {
  const fixture = await course([ARCHER, BOLT, body('Villager', 3, 'npc')])
  const bolt = loose(fixture)
  expect(bolt.alive).toBe(false)
  expect(defined(fixture.game.find('Villager')).get(Health)?.current).toBe(3)
})

it('flies along its yaw when nobody launches it, turned to face its flight', async () => {
  const fixture = await course([{ ...BOLT, position: [0, 1, 0], rotation: [0, 90, 0] }])
  const bolt = defined(fixture.game.find('Bolt'))
  fixture.step(30)
  expect(bolt.position.x).toBeCloseTo(6, 3)
  expect(bolt.position.z).toBeCloseTo(0, 3)
  defined(bolt.get(Projectile)).launch({ x: 0, y: 0, z: -2 })
  expect(bolt.node.rotation.y).toBeCloseTo(Math.PI, 5)
})

it('aims a turret from its Collider centre at the player within range', async () => {
  const tower: SceneEntityJson = {
    name: 'Tower',
    position: [0, 0, 0],
    components: [
      { type: 'Collider', props: { size: [1, 2, 1], offset: [0, 1, 0] } },
      { type: 'Shooter', props: { projectile: 'objects/bolt', aim: 'player', range: 8, muzzle: 1 } },
    ],
  }
  const player: SceneEntityJson = {
    name: 'Player',
    position: [0, 0.9, 5],
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
      { type: 'CharacterMotor' },
      { type: 'StateMachine', props: { role: 'player', ...CHARACTER_STATE_GRAPH } },
    ],
  }
  const fixture = await course([tower, player])
  fixture.step(1)
  const shot = defined(defined(fixture.game.find('Tower-shot-1')).get(Projectile))
  const at = defined(fixture.game.find('Player')).position
  const length = Math.hypot(at.y - 1, at.z)
  expect(shot.direction.x).toBeCloseTo(0, 5)
  expect(shot.direction.y).toBeCloseTo((at.y - 1) / length, 2)
  expect(shot.direction.z).toBeCloseTo(at.z / length, 2)
})
