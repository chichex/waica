// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from '../component.js'
import { Collider } from '../components/collider.js'
import { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import type { Game } from '../game.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, physicsFixture, worldOf, type PhysicsFixtureOptions } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { loadRapier } from './rapier-module.js'
import { CHAIN, door, live, ZERO_GRAVITY } from './test-hinges.js'

use3dTestEnvironment()

type Vec = [number, number, number]
type Props = Record<string, unknown>

/** Where the centre of a standing capsule of `walker` rests over a surface at height 0. */
const STAND = 0.92
const FLOATING: PhysicsFixtureOptions = { simulation: { gravity: [0, 0, 0] } }
const OFF = { enabled: false }

const solid = (name: string, at: Vec, props: Props = {}): SceneEntityJson => ({ name, position: at, components: [{ type: 'Collider', props }] })

const moving = (name: string, at: Vec, { props = {}, rigid = {} }: { props?: Props; rigid?: Props } = {}): SceneEntityJson => ({
  name,
  position: at,
  components: [{ type: 'Collider', props }, { type: 'RigidBody', props: rigid }],
})

const walker = (at: Vec): SceneEntityJson =>
  moving('Walker', at, { props: { shape: 'capsule', radius: 0.4, height: 1.8 }, rigid: { type: 'kinematic' } })

const entityOf = (game: Game, name: string) => defined(game.find(name))
const colliderOf = (game: Game, name: string): Collider => defined(entityOf(game, name).get(Collider))
const rigidOf = (game: Game, name: string): RigidBody => defined(entityOf(game, name).get(RigidBody))
const at = (game: Game, name: string) => entityOf(game, name).position
const bodyOf = (game: Game, name: string) => worldOf(game).recordOf(entityOf(game, name))

const EAST = { x: 1, y: 0, z: 0 }
const FROM_WEST = { x: -4, y: 1, z: 0 }
const ray = (game: Game): string | undefined => game.query.ray(FROM_WEST, EAST, 10)?.entity.name
const cast = (game: Game): string | undefined => game.query.cast({ shape: 'sphere', center: FROM_WEST, radius: 0.2 }, EAST, 10)?.entity.name

class Hears extends Component {
  static override componentName = 'Hears'
  static log: string[] = []
  override onCollide(other: Entity): void {
    Hears.log.push(`${this.entity.name}<-${other.name}`)
  }
}

/** Turns its entity's body on as soon as it is ready. */
class Wakes extends Component {
  static override componentName = 'Wakes'
  override onReady(): void {
    defined(this.entity.get(Collider)).enabled = true
  }
}

describe('a body turned off stops nobody (issue #573)', () => {
  const POST = { size: [1, 2, 4] }

  it.each<[string, SceneEntityJson]>([
    ['fixed', solid('Post', [2, 1, 0], POST)],
    ['kinematic', moving('Post', [2, 1, 0], { props: POST, rigid: { type: 'kinematic' } })],
    ['dynamic', moving('Post', [2, 1, 0], { props: POST, rigid: { mass: 10000 } })],
  ])('lets a character walk over a %s one, and stops it again once it is on', async (_kind, post) => {
    const { game, step } = await physicsFixture([FLOOR, walker([-2, STAND, 0]), post])
    colliderOf(game, 'Post').enabled = false
    rigidOf(game, 'Walker').desiredVelocity = { x: 2, z: 0 }

    step(180)

    expect(at(game, 'Walker').x).toBeCloseTo(4, 1)
    expect(at(game, 'Walker').y).toBeCloseTo(STAND, 1)

    colliderOf(game, 'Post').enabled = true
    rigidOf(game, 'Walker').desiredVelocity = { x: -2, z: 0 }
    step(180)

    expect(at(game, 'Walker').x).toBeCloseTo(2.9, 1)
  })
})

describe('no query or sensor finds a body turned off (issue #573)', () => {
  it('is found by a ray and a cast only while on, at once, with no step in between', async () => {
    const { game } = await physicsFixture([solid('Wall', [2, 1, 0], { size: [1, 2, 4] })])
    expect([ray(game), cast(game)]).toEqual(['Wall', 'Wall'])

    colliderOf(game, 'Wall').enabled = false
    expect([ray(game), cast(game)]).toEqual([undefined, undefined])

    colliderOf(game, 'Wall').enabled = true
    expect([ray(game), cast(game)]).toEqual(['Wall', 'Wall'])
  })

  it('tells a sensor about a body only while it is on, and a sensor turned off tells nothing', async () => {
    Hears.log = []
    const zone: SceneEntityJson = { name: 'Zone', position: [0, 1, 0], components: [{ type: 'Collider', props: { sensor: true, size: [4, 2, 4] } }, { type: 'Hears' }] }
    const { game, step } = await physicsFixture([zone, moving('Crate', [0, 1, 0], { props: OFF })], { components: { Hears }, ...FLOATING })
    const heard = (): string[] => {
      Hears.log = []
      step(1)
      return Hears.log
    }

    expect(heard()).toEqual([])
    colliderOf(game, 'Crate').enabled = true
    expect(heard()).toEqual(['Zone<-Crate'])
    colliderOf(game, 'Zone').enabled = false
    expect(heard()).toEqual([])
    colliderOf(game, 'Zone').enabled = true
    expect(heard()).toEqual(['Zone<-Crate'])
  })
})

describe('what turning a body off and on does (issue #573)', () => {
  it('drops a sleeping box when what held it is turned off', async () => {
    const { game, step } = await physicsFixture([FLOOR, solid('Table', [0, 0.5, 0], { size: [2, 1, 2] }), moving('Crate', [0, 1.5, 0])])
    step(240)
    expect(bodyOf(game, 'Crate')?.body.isSleeping()).toBe(true)

    colliderOf(game, 'Table').enabled = false
    step(90)

    expect(at(game, 'Crate').y).toBeCloseTo(0.5, 2)
  })

  it('comes back where the entity is now', async () => {
    const { game } = await physicsFixture([solid('Wall', [2, 1, 0])])
    colliderOf(game, 'Wall').enabled = false
    at(game, 'Wall').set(5, 1, 0)

    colliderOf(game, 'Wall').enabled = true

    expect(bodyOf(game, 'Wall')?.body.translation()).toEqual({ x: 5, y: 1, z: 0 })
    expect(game.query.ray(FROM_WEST, EAST, 20)?.distance).toBeCloseTo(8.5, 3)
  })

})

describe('a body turned on over another, or with a velocity asked of it (issue #573)', () => {
  it('behaves over another as a body created there does', async () => {
    const first = moving('First', [0, 0.5, 0])
    const turned = await physicsFixture([FLOOR, first, moving('Late', [0.3, 0.5, 0], { props: OFF })])
    const created = await physicsFixture([FLOOR, first])
    turned.step(1)
    created.step(1)
    colliderOf(turned.game, 'Late').enabled = true
    const late = created.game.spawn('Late')
    late.position.set(0.3, 0.5, 0)
    late.add(Collider)
    late.add(RigidBody)

    turned.step(60)
    created.step(60)

    for (const name of ['First', 'Late']) {
      at(turned.game, name).toArray().forEach((value, axis) => expect(value).toBeCloseTo(defined(at(created.game, name).toArray()[axis]), 3))
    }
    expect(Math.abs(at(turned.game, 'Late').x - at(turned.game, 'First').x)).toBeGreaterThan(0.5)
  })

  it('gives a kinematic body back its desiredVelocity', async () => {
    const { game, step } = await physicsFixture([FLOOR, walker([0, STAND, 0])])
    step(1)
    expect(rigidOf(game, 'Walker').grounded).toBe(true)
    rigidOf(game, 'Walker').desiredVelocity = { x: 2, z: 0 }
    colliderOf(game, 'Walker').enabled = false
    step(30)
    expect(at(game, 'Walker').x).toBe(0)
    expect(rigidOf(game, 'Walker').grounded).toBe(false)

    colliderOf(game, 'Walker').enabled = true
    step(60)

    expect(at(game, 'Walker').x).toBeCloseTo(2, 2)
  })
})

const THROWN = { velocity: [3, 0, 0] }
const thrown = (props: Props = {}): SceneEntityJson => moving('Crate', [0, 1, 0], { props, rigid: THROWN })

describe('a dynamic body turned on starts at rest (issue #573)', () => {
  it('does after being turned off in play, and moves with its velocity while it was never off', async () => {
    const { game, step } = await physicsFixture([thrown()], FLOATING)
    step(60)
    expect(at(game, 'Crate').x).toBeCloseTo(3, 3)

    colliderOf(game, 'Crate').enabled = false
    colliderOf(game, 'Crate').enabled = true
    step(60)

    expect(at(game, 'Crate').x).toBeCloseTo(3, 3)
  })

  it('does when the scene had it off', async () => {
    const { game, step } = await physicsFixture([thrown(OFF)], FLOATING)
    step(5)

    colliderOf(game, 'Crate').enabled = true
    step(60)

    expect(at(game, 'Crate').x).toBe(0)
  })

})

describe('a dynamic body turned on before it exists, or after it has stepped (issue #573)', () => {
  it('does when it is turned on before Rapier has loaded', async () => {
    let arrive = (): void => {}
    const gate = new Promise<void>((resolve) => {
      arrive = resolve
    })
    const physics: typeof loadRapier = async () => {
      await gate
      return loadRapier()
    }
    const { game, step } = await physicsFixture([thrown(OFF)], { ...FLOATING, settle: false, game: { physics } })
    expect(game.physics.world).toBeNull()

    colliderOf(game, 'Crate').enabled = true
    arrive()
    await game.assets.ready()
    step(60)

    expect(bodyOf(game, 'Crate')).toBeDefined()
    expect(at(game, 'Crate').x).toBe(0)
  })

  it("does when another component's onReady turns it on", async () => {
    const [collider, rigid] = defined(thrown(OFF).components)
    const crate: SceneEntityJson = { name: 'Crate', position: [0, 1, 0], components: [defined(collider), { type: 'Wakes' }, defined(rigid)] }
    const { game, step } = await physicsFixture([crate], { ...FLOATING, components: { Wakes } })

    step(60)

    expect(bodyOf(game, 'Crate')?.kind).toBe('dynamic')
    expect(at(game, 'Crate').x).toBe(0)
  })

})

describe('a body turned on that a step has had (issue #573)', () => {
  it('takes its velocity again once a step has had it: detach, then attach', async () => {
    const { game, step } = await physicsFixture([moving('Crate', [0, 1, 0])], FLOATING)
    const crate = entityOf(game, 'Crate')
    colliderOf(game, 'Crate').enabled = false
    colliderOf(game, 'Crate').enabled = true
    step(1)

    game.physics.detach(crate)
    rigidOf(game, 'Crate').velocity = [0, 0, 3]
    game.physics.attach(crate)
    step(60)

    expect(crate.position.z).toBeCloseTo(3, 3)
  })

  it('takes the velocity of a RigidBody added after a step', async () => {
    const { game, step } = await physicsFixture([solid('Crate', [0, 1, 0])], FLOATING)
    colliderOf(game, 'Crate').enabled = false
    colliderOf(game, 'Crate').enabled = true
    step(1)

    entityOf(game, 'Crate').add(RigidBody, { velocity: [3, 0, 0] })
    step(60)

    expect(at(game, 'Crate').x).toBeCloseTo(3, 3)
  })
})

describe('a body stays off until the game turns it on (issue #573)', () => {
  it('whatever attaches it or adds to it meanwhile', async () => {
    const { game, step } = await physicsFixture([solid('Wall', [2, 1, 0], OFF)])
    const wall = entityOf(game, 'Wall')

    game.physics.attach(wall)
    expect(bodyOf(game, 'Wall')).toBeUndefined()
    wall.add(RigidBody)
    step(5)

    expect(bodyOf(game, 'Wall')).toBeUndefined()
    expect(wall.position.y).toBe(1)
    colliderOf(game, 'Wall').enabled = true
    expect(bodyOf(game, 'Wall')?.kind).toBe('dynamic')
  })

  it('leaves detach and attach as they were while it is on', async () => {
    const { game } = await physicsFixture([solid('Wall', [2, 1, 0])])
    const wall = entityOf(game, 'Wall')

    game.physics.detach(wall)
    expect(ray(game)).toBeUndefined()
    game.physics.attach(wall)

    expect(ray(game)).toBe('Wall')
  })

  it('has the body its scene says after the scene loads again', async () => {
    const entities = [solid('Wall', [2, 1, 0])]
    const { game, registry, step } = await physicsFixture(entities)
    colliderOf(game, 'Wall').enabled = false

    loadScene(game, scene3d(entities), registry)
    step(1)

    expect(colliderOf(game, 'Wall').enabled).toBe(true)
    expect(ray(game)).toBe('Wall')
  })
})

describe('joints of a body turned off (issue #573)', () => {
  it('swings a door on its pivot again, with the same zero angle', async () => {
    const fixture = await physicsFixture([door()], { simulation: ZERO_GRAVITY })
    fixture.step(1)
    live(fixture).body.applyTorqueImpulse({ x: 0, y: 3, z: 0 }, true)
    fixture.step(30)
    const [angle] = live(fixture).state()
    expect(Math.abs(angle)).toBeGreaterThan(5)
    const collider = colliderOf(fixture.game, 'Door')

    collider.enabled = false
    fixture.step(10)
    collider.enabled = true
    fixture.step(1)

    expect(live(fixture).state()[0]).toBeCloseTo(angle, 2)
    live(fixture).body.applyTorqueImpulse({ x: 0, y: 3, z: 0 }, true)
    fixture.step(30)
    const { entity, state } = live(fixture)
    expect(Math.abs(state()[0] - angle)).toBeGreaterThan(5)
    // The hinge is at the door's local -x, which started at the world's origin on x and z.
    const pivot = entity.node.localToWorld(entity.position.clone().set(-1, 0, 0))
    expect(pivot.x).toBeCloseTo(0, 2)
    expect(pivot.z).toBeCloseTo(0, 2)
  })

  it('leaves what hangs from a support turned off waiting, and moving again once it is on', async () => {
    const fixture = await physicsFixture([...CHAIN, solid('Anchor', [0, 4, 0], { size: [0.6, 0.2, 0.6] })])
    fixture.step(5)
    const joints = (): number => worldOf(fixture.game).raw.impulseJoints.len()
    expect(joints()).toBe(CHAIN.length)

    colliderOf(fixture.game, 'Anchor').enabled = false
    fixture.step(30)

    expect(joints()).toBe(0)
    expect(CHAIN.map(({ name }) => live(fixture, name).body.isEnabled())).toEqual([false, false, false])

    colliderOf(fixture.game, 'Anchor').enabled = true
    fixture.step(1)

    expect(joints()).toBe(CHAIN.length)
    expect(CHAIN.map(({ name }) => live(fixture, name).body.isEnabled())).toEqual([true, true, true])
  })
})
