// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { authoringDefaults, Collider, Component, componentSpaceOf, RigidBody, StateMachine, type SceneComponentJson, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { CharacterMotor } from './character-motor.js'
import { Health } from './health.js'
import { MeleeAttack } from './melee-attack.js'
import { DamageGuard } from './test-damage-guard.js'

// Issue #181 CA-16 (the 3D strike) and CA-17 (knockback).

use3dTestEnvironment()

/** A capsule standing on the floor at (x, z), on `layer`, with a Health of 3 and whatever `extra` adds. */
function body(name: string, at: { x: number; z: number; layer: string }, extra: SceneComponentJson[] = []): SceneEntityJson {
  const { x, z, layer } = at
  return {
    name,
    position: [x, 0.9, z],
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, layer, collidesWith: layer === 'player' ? ['enemy'] : ['player'] } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
      { type: 'Health', props: { max: 3 } },
      ...extra,
    ],
  }
}

const HERO = body('Hero', { x: 0, z: 0, layer: 'player' }, [{ type: 'MeleeAttack', props: { range: 1.5, width: 1 } }])

async function arena(entities: SceneEntityJson[]): Promise<PhysicsFixture> {
  // Health updates after StateMachine, so the schedule needs it registered.
  const fixture = await physicsFixture([FLOOR, HERO, ...entities], { components: { MeleeAttack, Health, CharacterMotor, StateMachine } })
  fixture.step(10)
  return fixture
}

const healthOf = (fixture: PhysicsFixture, name: string): number => defined(defined(fixture.game.find(name)).get(Health)).current
const strike = (fixture: PhysicsFixture): string[] =>
  defined(defined(fixture.game.find('Hero')).get(MeleeAttack)).strike().map((entity) => entity.name)

it('declares both spaces and a height used only in 3D (CA-16)', () => {
  expect(componentSpaceOf(MeleeAttack)).toBe('both')
  expect(authoringDefaults(MeleeAttack)).toMatchObject({ damage: 1, range: 1, width: 1, height: 2, knockbackSpeed: 8 })
})

it('damages a target in front of the attacker’s yaw and not one behind it (CA-16)', async () => {
  const fixture = await arena([body('Front', { x: 0, z: 1.2, layer: 'enemy' }), body('Behind', { x: 0, z: -1.2, layer: 'enemy' })])

  expect(strike(fixture)).toEqual(['Front'])
  expect([healthOf(fixture, 'Hero'), healthOf(fixture, 'Front'), healthOf(fixture, 'Behind')]).toEqual([3, 2, 3])

  defined(fixture.game.find('Hero')).node.rotation.y = Math.PI
  fixture.step(20)
  expect(strike(fixture)).toEqual(['Behind'])
})

it('reaches no enemy whose Collider is off, and a wall that is off covers nobody (issue #573)', async () => {
  const hero = body('Hero', { x: 0, z: 0, layer: 'player' }, [{ type: 'MeleeAttack', props: { range: 1.5, width: 1, blockedByWalls: true, knockbackSpeed: 0 } }])
  const wall: SceneEntityJson = { name: 'Wall', position: [0, 1, 0.6], components: [{ type: 'Collider', props: { size: [2, 2, 0.1] } }] }
  const fixture = await physicsFixture([FLOOR, hero, wall, body('Front', { x: 0, z: 1.2, layer: 'enemy' })], {
    components: { MeleeAttack, Health, CharacterMotor, StateMachine },
  })
  fixture.step(10)
  const colliderOf = (name: string): Collider => defined(defined(fixture.game.find(name)).get(Collider))
  const blow = (): string[] => {
    fixture.step(20)
    return strike(fixture)
  }

  expect(blow()).toEqual([])
  colliderOf('Wall').enabled = false
  expect(blow()).toEqual(['Front'])
  colliderOf('Front').enabled = false
  expect(blow()).toEqual([])
  colliderOf('Front').enabled = true
  expect(blow()).toEqual(['Front'])
})

it('lands a blow on a target that the attacker goes through and overlaps (issue #569)', async () => {
  const hero = body('Hero', { x: 0, z: 0, layer: 'player' }, [{ type: 'MeleeAttack', props: { range: 1.5, width: 1 } }])
  const components = (hero.components ?? []).map((component) =>
    component.type === 'Collider' ? { ...component, props: { ...component.props, passesThrough: ['enemy'] } } : component,
  )
  const fixture = await physicsFixture([FLOOR, { ...hero, components }, body('Front', { x: 0, z: 0.3, layer: 'enemy' })], {
    components: { MeleeAttack, Health, CharacterMotor, StateMachine },
  })
  fixture.step(10)
  expect(defined(fixture.game.find('Front')).position.z).toBeCloseTo(0.3, 3)

  expect(strike(fixture)).toEqual(['Front'])
  expect(healthOf(fixture, 'Front')).toBe(2)
})

it('anchors the box on the attacker’s collider, so a low target in front is hit whatever the origin (CA-16)', async () => {
  // A slime 0.6 tall standing in front: the Hero's capsule is centred on its origin at y 0.9, so a box from the origin up would pass over it.
  const slime: SceneEntityJson = {
    name: 'Slime',
    position: [0, 0.3, 1.2],
    components: [
      { type: 'Collider', props: { shape: 'box', size: [0.8, 0.6, 0.8], layer: 'enemy', collidesWith: ['player'] } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
      { type: 'Health', props: { max: 3 } },
    ],
  }
  const fixture = await arena([slime])

  expect(strike(fixture)).toEqual(['Slime'])
})

it('reaches range forward and width across, and respects the attacker’s collision mask (CA-16)', async () => {
  const fixture = await arena([
    body('Far', { x: 0, z: 2.4, layer: 'enemy' }),
    body('Wide', { x: 1.4, z: 0.8, layer: 'enemy' }),
    body('Friend', { x: 0, z: 1.2, layer: 'player' }),
  ])

  expect(strike(fixture)).toEqual([])
  expect(healthOf(fixture, 'Friend')).toBe(3)
})

it('pushes the hit body’s CharacterMotor away from the attacker at knockbackSpeed for 0.15 s (CA-17)', async () => {
  const fixture = await arena([body('Front', { x: 0, z: 1.2, layer: 'enemy' }, [{ type: 'CharacterMotor' }])])
  const front = defined(fixture.game.find('Front'))
  const start = front.position.z

  expect(strike(fixture)).toEqual(['Front'])
  fixture.step(30)

  expect(front.position.z - start).toBeCloseTo(8 * 0.15, 1)
  expect(Math.abs(front.position.x)).toBeLessThan(1e-3)
})

it('lets a wall stop the push (CA-17)', async () => {
  const wall: SceneEntityJson = { name: 'Wall', position: [0, 1, 2], components: [{ type: 'Collider', props: { size: [4, 2, 0.2] } }] }
  const fixture = await arena([body('Front', { x: 0, z: 1.2, layer: 'enemy' }, [{ type: 'CharacterMotor' }]), wall])

  strike(fixture)
  fixture.step(30)

  expect(defined(fixture.game.find('Front')).position.z).toBeLessThan(2 - 0.1 - 0.4 + 0.02)
})

/** A wall across the walk north, 0.1 thick, centred at `z`. */
const wallAt = (z: number): SceneEntityJson => ({ name: 'Wall', position: [0, 1, z], components: [{ type: 'Collider', props: { size: [4, 2, 0.1] } }] })

/** Who the Hero's blow hurts with `blockedByWalls` on. */
function strikeBlockedByWalls(fixture: PhysicsFixture): string[] {
  defined(defined(fixture.game.find('Hero')).get(MeleeAttack)).blockedByWalls = true
  return strike(fixture)
}

it('strikes through a wall, unless blockedByWalls (issue #413)', async () => {
  const fixture = await arena([body('Front', { x: 0, z: 1.2, layer: 'enemy' }), wallAt(0.6)])

  expect(strike(fixture)).toEqual(['Front'])
  expect(strikeBlockedByWalls(fixture)).toEqual([])
  expect(healthOf(fixture, 'Front')).toBe(2)
})

it('is not covered by a wall behind the target, nor by another enemy in between (issue #413)', async () => {
  const fixture = await arena([body('Near', { x: 0, z: 0.9, layer: 'enemy' }), body('Far', { x: 0, z: 1.8, layer: 'enemy' }), wallAt(2.3)])

  expect(strikeBlockedByWalls(fixture)).toEqual(['Near', 'Far'])
})

it.each([
  ['on', 0],
  ['just under', -0.1],
])('is stopped by a wall and not by the floor when an attacker without a Collider has its origin %s it (issue #413)', async (_where, y) => {
  const totem: SceneEntityJson = { name: 'Totem', position: [1.5, y, 0], components: [{ type: 'MeleeAttack', props: { range: 1.5, blockedByWalls: true } }] }
  const fixture = await arena([totem, body('Front', { x: 1.5, z: 1.2, layer: 'enemy' }), wallAt(0.6)])
  const attack = defined(defined(fixture.game.find('Totem')).get(MeleeAttack))

  expect(attack.strike()).toEqual([])
  defined(fixture.game.find('Wall')).destroy()
  fixture.step(1)
  expect(attack.strike().map((entity) => entity.name)).toEqual(['Front'])
})

it('neither pushes nor reports a target that blocks the blow (issue #413)', async () => {
  const fixture = await arena([body('Front', { x: 0, z: 1.2, layer: 'enemy' }, [{ type: 'CharacterMotor' }])])
  const front = defined(fixture.game.find('Front'))
  front.add(DamageGuard)
  const start = front.position.z

  expect(strike(fixture)).toEqual([])
  fixture.step(30)

  expect(healthOf(fixture, 'Front')).toBe(3)
  expect(front.position.z).toBeCloseTo(start, 3)
})

/** Strikes with the entity's MeleeAttack from inside the 11th Simulation Step after it is ready. */
class StepStriker extends Component {
  static override componentName = 'StepStriker'
  private steps = 0
  override onUpdate(): void {
    this.steps += 1
    if (this.steps === 11) this.entity.get(MeleeAttack)?.strike()
  }
}

it('pushes for the same 9 steps whether the hit body updates before or after the attacker (CA-17)', async () => {
  const hero = body('Hero', { x: 0, z: 0, layer: 'player' }, [{ type: 'MeleeAttack', props: { range: 1.5, width: 1 } }, { type: 'StepStriker' }])
  const front = body('Front', { x: 0, z: 1.2, layer: 'enemy' }, [{ type: 'CharacterMotor' }])
  const counts: number[] = []
  // Entities update in scene order: the hit body after the attacker, then before it.
  for (const entities of [[hero, front], [front, hero]]) {
    const fixture = await physicsFixture([FLOOR, ...entities], { components: { MeleeAttack, Health, CharacterMotor, StateMachine, StepStriker } })
    const pushed = defined(defined(fixture.game.find('Front')).get(RigidBody))
    let steps = 0
    for (let frame = 0; frame < 40; frame += 1) {
      fixture.step(1)
      if (pushed.desiredVelocity.z > 7) steps += 1
    }
    counts.push(steps)
  }

  expect(counts).toEqual([9, 9])
})

/** One entity's component state in a Runtime Snapshot, as inspect_runtime reports it. */
function snapshotState(fixture: PhysicsFixture, name: string, type: string): Record<string, unknown> {
  const entity = fixture.bridge.inspect().entities.find((candidate) => candidate.name === name)
  const state = entity?.components.find((component) => component.type === type)?.state
  return state && typeof state === 'object' && !Array.isArray(state) ? state : {}
}

it('reports a pending push in the hit body’s Health snapshot, and nothing once it is over (CA-17)', async () => {
  const fixture = await arena([body('Front', { x: 0, z: 1.2, layer: 'enemy' }, [{ type: 'CharacterMotor' }])])
  expect(snapshotState(fixture, 'Front', 'Health')).not.toHaveProperty('knockback')

  strike(fixture)
  fixture.step(1)
  const pushed = snapshotState(fixture, 'Front', 'Health').knockback as { x: number; z: number; until: number }
  expect(pushed.x).toBeCloseTo(0, 6)
  expect(pushed.z).toBeCloseTo(8, 6)
  expect(pushed.until).toBeGreaterThan(fixture.game.time.now)
  fixture.step(20)
  expect(snapshotState(fixture, 'Front', 'Health')).not.toHaveProperty('knockback')
})
