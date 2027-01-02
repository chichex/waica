// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from '../component.js'
import { Collider } from '../components/collider.js'
import { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import type { Game } from '../game.js'
import { mountBall } from './ball-joint.js'
import { registerPlatformMotion } from './platform-move.js'
import type { RapierBody } from './rapier-module.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, worldOf } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { assemblyOf, CAPSULE, KNIGHT, knightFixture, WALK_BODY } from './test-ragdolls.js'

use3dTestEnvironment()
afterEach(() => vi.unstubAllGlobals())

const OTHER: SceneEntityJson = { name: 'Walker', position: [-1.8, 0, 0], components: WALK_BODY }

async function collisionWithCapsule(ordinary: boolean) {
  const { components = [] } = KNIGHT
  const knight: SceneEntityJson = { ...KNIGHT, position: [0, 0, 0], components: [
    ...components.filter(({ type }) => type !== 'Ragdoll'),
    { type: 'Ragdoll', props: { bones: ['hips', 'chest'].map((bone) => ({ bone, ...CAPSULE })) } },
  ] }
  const { game, hero, ragdoll, step } = await knightFixture([OTHER, knight], { simulation: { gravity: [0, 0, 0] } })
  step(1)
  expect(ragdoll.goLimp()).toBe(true)
  const assembly = assemblyOf(game)
  const obstacle = ordinary ? equivalentAssembly(game, hero) : assembly.root.record.body
  const walker = defined(game.find('Walker'))
  defined(walker.get(RigidBody)).desiredVelocity = { x: 3, z: 0 }
  step(40)
  return { walker: walker.position.x, capsule: obstacle.translation().x }
}

function equivalentAssembly(game: Game, hero: Entity): RapierBody {
  const assembly = assemblyOf(game)
  const bodies = assembly.limbs.map(({ record }) => equivalentCapsule(game, record.body))
  hero.destroy()
  for (const { parent, child, pivots } of assembly.ties) {
    mountBall(worldOf(game), { target: defined(bodies[parent]), leaf: defined(bodies[child]) }, pivots)
  }
  return defined(bodies[assembly.limbs.indexOf(assembly.root)])
}

function equivalentCapsule(game: Game, body: RapierBody): RapierBody {
  const at = body.translation()
  const q = body.rotation()
  const mass = body.mass()
  const entity = game.spawn('Capsule')
  entity.position.set(at.x, at.y, at.z)
  entity.node.quaternion.set(q.x, q.y, q.z, q.w)
  entity.add(Collider, { shape: 'capsule', ...CAPSULE })
  entity.add(RigidBody, { mass, linearDamping: 0.15, angularDamping: 0.8 })
  const ordinary = defined(worldOf(game).recordOf(entity)).body
  ordinary.enableCcd(true)
  return ordinary
}

it('responds to a walking character like ordinary jointed dynamic capsules of the same mass', async () => {
  const limp = await collisionWithCapsule(false)
  const dynamic = await collisionWithCapsule(true)
  expect(limp.capsule).toBeGreaterThan(0.05)
  expect(limp.walker).toBeLessThan(0.19)
  expect(limp.capsule).toBeCloseTo(dynamic.capsule, 3)
  expect(limp.walker).toBeCloseTo(dynamic.walker, 3)
})

const box = (name: string, y: number): SceneEntityJson => ({ name, position: [0, y, 0], components: [{ type: 'Collider', props: { size: [4, 0.2, 4] } }] })

it('rejects a platform step that would squeeze limp limbs against a ceiling', async () => {
  const { game, ragdoll, step } = await knightFixture([box('Lift', 2.5), box('Ceiling', 5.6), KNIGHT], { simulation: { gravity: [0, 0, 0] } })
  const lift = defined(game.find('Lift'))
  const committed = vi.fn()
  registerPlatformMotion(defined(lift.get(Collider)), {
    prepare: () => ({ destinations: [{ x: 0, y: 5.4, z: 0 }], commit: committed }), inspect: () => null,
  })
  expect(ragdoll.goLimp()).toBe(true)
  step(1)
  expect(committed).not.toHaveBeenCalled()
  expect(lift.position.y).toBe(2.5)
  defined(game.find('Ceiling')).destroy()
  step(1)
  expect(committed).toHaveBeenCalledOnce()
  expect(lift.position.y).toBeCloseTo(5.4)
})

it('tests where once per limp entity, even when a volume overlaps several limbs', async () => {
  const { game, hero, ragdoll, step } = await knightFixture([KNIGHT])
  expect(ragdoll.goLimp()).toBe(true)
  step(1)
  const where = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  expect(game.query.area({ shape: 'sphere', center: hero.position, radius: 4, colliders: 'all' }, { where })).toEqual([])
  expect(where).toHaveBeenCalledExactlyOnceWith(hero)
})

it.each(['ray', 'cast'] as const)('a %s skips every limb once where declines the entity', async (kind) => {
  const { game, hero, ragdoll, step } = await knightFixture([KNIGHT])
  expect(ragdoll.goLimp()).toBe(true)
  step(1)
  const { root, limbs } = assemblyOf(game)
  const from = root.record.shape.translation()
  const to = defined(limbs.find(({ bone }) => bone.name === 'head')).record.shape.translation()
  const aim = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }
  const where = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  const hit = kind === 'ray'
    ? game.query.ray(from, aim, 3, { where })
    : game.query.cast({ shape: 'sphere', center: from, radius: 0.05 }, aim, 3, { where })
  expect(hit).toBeNull()
  expect(where).toHaveBeenCalledExactlyOnceWith(hero)
})

/** The Knight with `props` on its Collider and, unless it is the preset's, these bones. */
function knightWith(props: Record<string, unknown>, at: [number, number, number], bones?: readonly string[]): SceneEntityJson {
  const components = (KNIGHT.components ?? []).map((component) => {
    if (component.type === 'Collider') return { ...component, props: { ...component.props, ...props } }
    if (component.type !== 'Ragdoll' || !bones) return component
    return { type: 'Ragdoll', props: { bones: bones.map((bone) => ({ bone, radius: 0.3, height: 0.6 })) } }
  })
  return { ...KNIGHT, position: at, components }
}

/** A Knight gone limp at `height`, with a thin slab of the layer `prop` 2 up, centred at `x`. */
async function limpOverSlab(passesThrough: string[], { height, x = 0 }: { height: number; x?: number }) {
  const slab: SceneEntityJson = { name: 'Slab', position: [x, 2, 0], components: [{ type: 'Collider', props: { size: [12, 0.1, 12], layer: 'prop' } }] }
  // The walking body goes through it too, so it is limp above it or inside it from the start.
  const { game, ragdoll, step } = await knightFixture([FLOOR, slab, knightWith({ passesThrough }, [0, height, 0])])
  step(1)
  expect(ragdoll.goLimp()).toBe(true)
  const heights = (): number[] => assemblyOf(game).limbs.map(({ record }) => record.body.translation().y)
  return { step, heights }
}

it.each([
  { what: 'go through', passesThrough: ['prop'], through: true },
  { what: 'rest on', passesThrough: [], through: false },
])('limp capsules $what a slab of a layer the character names or not', async ({ passesThrough, through }) => {
  const { step, heights } = await limpOverSlab(passesThrough, { height: 3 })

  step(300)

  expect(Math.max(...heights()) < 1.9).toBe(through)
  expect(Math.min(...heights())).toBeGreaterThan(-0.2)
})

it('limp capsules that fall fast cross a slab they go through as if it were not there, step by step', async () => {
  const crossing = await limpOverSlab(['prop'], { height: 9 })
  // The same scene with the slab out of the way of the fall.
  const clear = await limpOverSlab(['prop'], { height: 9, x: 100 })
  let steps = 0

  while (steps < 200 && Math.max(...crossing.heights()) >= 1.9) {
    crossing.step(1)
    clear.step(1)
    steps += 1
    const expected = clear.heights()
    crossing.heights().forEach((height, limb) => expect(height, `limb ${limb}, step ${steps}`).toBeCloseTo(defined(expected[limb]), 3))
  }

  expect(Math.max(...crossing.heights())).toBeLessThan(1.9)
})

/** Records who it was told about. */
class Hears extends Component {
  static override componentName = 'Hears'
  static log: string[] = []
  override onCollide(other: Entity): void {
    Hears.log.push(`${this.entity.name}<-${other.name}`)
  }
}

it('keeps the capsules of one character colliding when it names its own layer, and tells another entity once', async () => {
  const other: SceneEntityJson = {
    name: 'Other', position: [0, 1.5, 0],
    components: [{ type: 'Collider', props: { size: [3, 3, 3], layer: 'other', collidesWith: ['knight'] } }, { type: 'Hears' }],
  }
  const knight = knightWith({ layer: 'knight', passesThrough: ['knight', 'other'] }, [0, 0.5, 0], ['hips', 'upperleg.l', 'upperleg.r'])
  const { game, ragdoll, step } = await knightFixture([other, knight], { components: { Hears }, simulation: { gravity: [0, 0, 0] } })
  step(1)
  expect(ragdoll.goLimp()).toBe(true)
  Hears.log = []

  step(1)

  expect(Hears.log).toEqual(['Other<-Knight'])
  const [, left, right] = assemblyOf(game).limbs.map(({ record }) => record.shape)
  let points = 0
  worldOf(game).raw.contactPair(defined(left), defined(right), (manifold) => { points += manifold.numSolverContacts() })
  expect(points).toBeGreaterThan(0)
})

it('leaves the world visible to queries and to other characters when it recovers', async () => {
  const bystander: SceneEntityJson = { name: 'Walker', position: [5, 0.02, 5], components: WALK_BODY }
  const { game, ragdoll, walking, step } = await knightFixture([FLOOR, KNIGHT, bystander])
  const other = defined(defined(game.find('Walker')).get(RigidBody))
  const floorBelow = (): string | undefined => game.query.ray({ x: 8, y: 3, z: -8 }, { x: 0, y: -1, z: 0 }, 50)?.entity.name
  step(30)
  expect(ragdoll.goLimp()).toBe(true)
  step(120)

  expect(ragdoll.recover()).toBe(true)
  expect(floorBelow()).toBe('Floor')
  step(1)

  expect(floorBelow()).toBe('Floor')
  expect([other.grounded, walking.grounded]).toEqual([true, true])
})
