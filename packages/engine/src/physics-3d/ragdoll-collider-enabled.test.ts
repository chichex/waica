// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component, type BodyContact } from '../component.js'
import { Collider } from '../components/collider.js'
import { Ragdoll } from '../components/ragdoll.js'
import type { Entity } from '../entity.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, worldOf } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { expectCounts, KNIGHT, knightFixture, WALK_BODY } from './test-ragdolls.js'

// Issue #573: a ragdoll and the `enabled` of the Collider it came from.

use3dTestEnvironment()
afterEach(() => vi.unstubAllGlobals())

it('leaves a falling ragdoll alone when its Collider is turned off, and stands it up with no body', async () => {
  const [off, on] = [await knightFixture(), await knightFixture()]
  for (const fixture of [off, on]) {
    fixture.step(1)
    expect(fixture.ragdoll.goLimp()).toBe(true)
    fixture.step(30)
  }
  const collider = defined(off.hero.get(Collider))

  collider.enabled = false
  expectCounts(off.game, 12, 10)
  off.step(150)
  on.step(150)

  expect(off.hero.position.toArray()).toEqual(on.hero.position.toArray())
  expect(off.ragdoll.recover()).toBe(true)
  expect(on.ragdoll.recover()).toBe(true)
  expect(worldOf(off.game).recordOf(off.hero)).toBeUndefined()
  expectCounts(off.game, 1, 0)
  expect(off.hero.position.y).toBe(on.hero.position.y)
  expect(off.ragdoll.goLimp()).toBe(false)

  collider.enabled = true
  expect(worldOf(off.game).recordOf(off.hero)?.body.translation().y).toBeCloseTo(0.02, 3)
  off.step(1)
  expect(off.walking.grounded).toBe(true)
})

class Fells extends Component {
  static override componentName = 'Fells'
  override onCollide(other: Entity): void {
    other.get(Ragdoll)?.goLimp()
  }
}

class Sees extends Component {
  static override componentName = 'Sees'
  readonly seen: string[] = []
  override onCollide(other: Entity): void {
    this.seen.push(other.name)
  }
}

it('keeps telling the sensors of a step in which one of them limps the character', async () => {
  const zone = (name: string, type: string): SceneEntityJson => ({
    name, position: [0, 3, 0], components: [{ type: 'Collider', props: { sensor: true, size: [4, 8, 4], collidesWith: ['default'] } }, { type }],
  })
  const { game, ragdoll, step } = await knightFixture([FLOOR, zone('First', 'Fells'), zone('Second', 'Sees'), KNIGHT], { components: { Fells, Sees } })

  step(1)

  expect(ragdoll.limp).toBe(true)
  expect(defined(game.find('Second')?.get(Sees)).seen).toContain('Knight')
})

class Touches extends Component {
  static override componentName = 'Touches'
  readonly contacts: BodyContact[] = []

  override onBodyContact(contact: BodyContact): void {
    this.contacts.push(contact)
  }
}

it('keeps telling the contacts of a ragdoll whose Collider is turned off', async () => {
  const witness: SceneEntityJson = { name: 'Witness', position: [0, 2.8, 0.3], components: [...WALK_BODY, { type: 'Touches' }] }
  const { game, hero, ragdoll, step } = await knightFixture([FLOOR, KNIGHT, witness], { components: { Touches } })
  expect(ragdoll.goLimp()).toBe(true)
  defined(hero.get(Collider)).enabled = false

  step(1)

  expect(defined(game.find('Witness')?.get(Touches)).contacts.map(({ other }) => other.name)).toEqual(['Knight'])
})
