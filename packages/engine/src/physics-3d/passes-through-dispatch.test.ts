// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component, type BodyContact } from '../component.js'
import { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { physicsFixture, worldOf } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { modelledFixture, solidOf } from './test-model-collider.js'

use3dTestEnvironment()

/** Records who it was told about, by owner name. */
class Hears extends Component {
  static override componentName = 'Hears'
  static log: string[] = []
  override onCollide(other: Entity): void {
    Hears.log.push(`${this.entity.name}<-${other.name}`)
  }
}

/** Records the solid contacts it is told about. */
class Touches extends Component {
  static override componentName = 'Touches'
  static log: string[] = []
  override onBodyContact({ other }: BodyContact): void {
    Touches.log.push(`${this.entity.name}<-${other.name}`)
  }
}

const FLOATING = { gravity: [0, 0, 0] as [number, number, number] }
const A = { layer: 'a', collidesWith: ['b'] }
const B = { layer: 'b', collidesWith: ['a'] }

/** A unit box that moves and listens, dynamic unless `rigid` says otherwise. */
const solid = (name: string, x: number, { rigid = {}, ...props }: Record<string, unknown>): SceneEntityJson => ({
  name,
  position: [x, 1, 0],
  components: [{ type: 'Collider', props }, { type: 'RigidBody', props: rigid as Record<string, unknown> }, { type: 'Hears' }, { type: 'Touches' }],
})

const KINEMATIC = { type: 'kinematic' }

async function scene(entities: SceneEntityJson[]) {
  Hears.log = []
  Touches.log = []
  return physicsFixture(entities, { components: { Hears, Touches }, simulation: FLOATING })
}

/** Who was told what over three steps. */
async function heard(entities: SceneEntityJson[]): Promise<string[]> {
  const { step } = await scene(entities)
  step(3)
  return Hears.log
}

describe('solids that go through each other are told by onCollide (issue #569)', () => {
  it.each<[string, string[], string[]]>([
    ['one of them declares', ['b'], []],
    ['both declare', ['b'], ['a']],
  ])('tells each side once per step when %s the field, with no onBodyContact', async (_who, first, second) => {
    const log = await heard([solid('A', 0, { ...A, passesThrough: first }), solid('B', 0.5, { ...B, passesThrough: second })])

    expect(log).toEqual(['A<-B', 'B<-A', 'A<-B', 'B<-A', 'A<-B', 'B<-A'])
    expect(Touches.log).toEqual([])
  })

  it('tells the earlier-spawned side first when only the later one declares the field', async () => {
    const log = await heard([solid('A', 0, A), solid('B', 0.5, { ...B, passesThrough: ['a'] })])

    expect(log.slice(0, 2)).toEqual(['A<-B', 'B<-A'])
  })

  it('tells two characters that walk through each other while they overlap, and no more once apart', async () => {
    const { game, step } = await scene([solid('A', -2, { ...A, passesThrough: ['b'], rigid: KINEMATIC }), solid('B', 2, { ...B, rigid: KINEMATIC })])
    const first = defined(game.find('A'))
    const second = defined(game.find('B'))
    defined(first.get(RigidBody)).desiredVelocity = { x: 2, z: 0 }
    defined(second.get(RigidBody)).desiredVelocity = { x: -2, z: 0 }
    const heardAfter = (steps: number): string[] => {
      step(steps - 1)
      Hears.log = []
      step(1)
      return Hears.log
    }

    // Unit boxes 4 apart that close 4 units a second: they overlap from about step 45 to step 75.
    expect(heardAfter(30)).toEqual([])
    expect(heardAfter(30)).toEqual(['A<-B', 'B<-A'])
    expect(heardAfter(30)).toEqual([])
    expect(first.position.x).toBeGreaterThan(second.position.x)
  })

  it('does not tell a solid that has the default mask', async () => {
    const log = await heard([solid('A', 0, { ...A, passesThrough: ['b'] }), solid('B', 0.5, { layer: 'b' })])

    expect(log).toEqual(['A<-B', 'A<-B', 'A<-B'])
  })

  it('says nothing of solids that block each other, which touch as before', async () => {
    const log = await heard([solid('A', 0, A), solid('B', 0.9, B)])

    expect(log).toEqual([])
    expect(Touches.log).not.toEqual([])
  })
})

describe('a level made of a file that lets others through (ADR 0097)', () => {
  const level = (shape: 'mesh' | 'hull', { name = 'Level', passesThrough = ['a', 'b'] } = {}) =>
    solidOf(shape, { name, position: [0, 0, 0], size: [6, 1, 6], ...A, passesThrough, extra: [{ type: 'Hears' }] })
  const ghost = (name: string, x: number, props: Record<string, unknown> = B) => solid(name, x, { ...props, rigid: KINEMATIC })

  it.each(['mesh', 'hull'] as const)('tells a %s and who crosses it, and asks nothing with its own shape', async (shape) => {
    Hears.log = []
    const entities = [level(shape), ghost('Inside', 0), ghost('Apart', 9), ghost('Solid', 1, { layer: 'c', collidesWith: ['a'] })]
    const { game, step } = await modelledFixture(entities, { components: { Hears, Touches }, simulation: FLOATING })
    step(1)
    const { raw } = worldOf(game)
    const asked = vi.spyOn(raw, 'intersectionsWithShape')
    const own = defined(worldOf(game).recordOf(defined(game.find('Level')))).shape.shape.type
    Hears.log = []

    step(1)

    expect(Hears.log).toEqual(['Level<-Inside', 'Inside<-Level'])
    expect(asked.mock.calls.length).toBeGreaterThan(0)
    expect(asked.mock.calls.filter(([, , { type }]) => type === own)).toEqual([])
  })
  it('asks once per body that crosses, however many heavy ones let it through', async () => {
    Hears.log = []
    const barrels = Array.from({ length: 5 }, (_, i) => level('hull', { name: `Barrel${i}`, passesThrough: ['b'] }))
    const { game, step } = await modelledFixture([...barrels, solid('One', 0, B), solid('Two', 2, B)], { components: { Hears, Touches }, simulation: FLOATING })
    step(1)
    const asked = vi.spyOn(worldOf(game).raw, 'intersectionsWithShape')
    Hears.log = []

    step(1)

    expect(asked).toHaveBeenCalledTimes(2)
    expect(Hears.log).toHaveLength(2 * 5 * 2)
  })

  it('still tells two levels that go through each other, as heavy as they are', async () => {
    Hears.log = []
    const other = solidOf('mesh', { name: 'Other', position: [1, 0.2, 0], size: [6, 1, 6], layer: 'b', collidesWith: ['a'], extra: [{ type: 'Hears' }] })
    const { step } = await modelledFixture([level('mesh'), other], { components: { Hears, Touches }, simulation: FLOATING })

    step(1)

    expect(Hears.log).toEqual(['Level<-Other', 'Other<-Level'])
  })
})
