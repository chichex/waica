// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Collider } from '../components/collider.js'
import { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import type { Game } from '../game.js'
import type { RapierBody } from './rapier-module.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { worldOf } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { assemblyOf, CAPSULE, KNIGHT, knightFixture, WALK_BODY } from './test-ragdolls.js'

use3dTestEnvironment()
afterEach(() => vi.unstubAllGlobals())

const OTHER: SceneEntityJson = { name: 'Walker', position: [-1.8, 0, 0], components: WALK_BODY }

async function collisionWithCapsule(ordinary: boolean) {
  const { components = [] } = KNIGHT
  const knight: SceneEntityJson = { ...KNIGHT, position: [0, 0, 0], components: [
    ...components.filter(({ type }) => type !== 'Ragdoll'),
    { type: 'Ragdoll', props: { bones: [{ bone: 'hips', ...CAPSULE }] } },
  ] }
  const { game, hero, ragdoll, step } = await knightFixture([OTHER, knight], { simulation: { gravity: [0, 0, 0] } })
  step(1)
  expect(ragdoll.goLimp()).toBe(true)
  const limb = assemblyOf(game).root.record.body
  const obstacle = ordinary ? equivalentCapsule(game, hero, limb) : limb
  const walker = defined(game.find('Walker'))
  defined(walker.get(RigidBody)).desiredVelocity = { x: 3, z: 0 }
  step(40)
  return { walker: walker.position.x, capsule: obstacle.translation().x }
}

function equivalentCapsule(game: Game, hero: Entity, body: RapierBody): RapierBody {
  const at = body.translation()
  const q = body.rotation()
  const mass = body.mass()
  hero.destroy()
  const entity = game.spawn('Capsule')
  entity.position.set(at.x, at.y, at.z)
  entity.node.quaternion.set(q.x, q.y, q.z, q.w)
  entity.add(Collider, { shape: 'capsule', ...CAPSULE })
  entity.add(RigidBody, { mass, linearDamping: 0.15, angularDamping: 0.8 })
  const ordinary = defined(worldOf(game).recordOf(entity)).body
  ordinary.enableCcd(true)
  return ordinary
}

it('responds to a walking character like an ordinary dynamic capsule of the same mass', async () => {
  const limp = await collisionWithCapsule(false)
  const dynamic = await collisionWithCapsule(true)
  expect(limp.capsule).toBeGreaterThan(0.05)
  expect(limp.walker).toBeLessThan(0.19)
  expect(limp.capsule).toBeCloseTo(dynamic.capsule, 3)
  expect(limp.walker).toBeCloseTo(dynamic.walker, 3)
})
