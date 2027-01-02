// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Collider } from '../components/collider.js'
import { RigidBody } from '../components/rigid-body.js'
import type { Game } from '../game.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, physicsFixture, worldOf, type PhysicsFixtureOptions } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { registerPlatformMotion } from './platform-move.js'

use3dTestEnvironment()

type Vec = [number, number, number]
type Props = Record<string, unknown>

/** Where the centre of a standing capsule of `walker` rests over a surface at height 0. */
const STAND = 0.92
const FLOATING: PhysicsFixtureOptions = { simulation: { gravity: [0, 0, 0] } }

const walker = (name: string, at: Vec, props: Props = {}): SceneEntityJson => ({
  name,
  position: at,
  components: [{ type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, ...props } }, { type: 'RigidBody', props: { type: 'kinematic' } }],
})

const solid = (name: string, at: Vec, props: Props = {}): SceneEntityJson => ({ name, position: at, components: [{ type: 'Collider', props }] })

const moving = (name: string, at: Vec, { props = {}, rigid = {} }: { props?: Props; rigid?: Props } = {}): SceneEntityJson => ({
  name,
  position: at,
  components: [{ type: 'Collider', props }, { type: 'RigidBody', props: rigid }],
})

const wall = (x: number, props: Props = {}): SceneEntityJson => solid('Wall', [x, 1.5, 0], { size: [0.2, 3, 4], ...props })

const entityOf = (game: Game, name: string) => defined(game.find(name))
const colliderOf = (game: Game, name: string): Collider => defined(entityOf(game, name).get(Collider))
const at = (game: Game, name: string) => entityOf(game, name).position

function walk(game: Game, name: string, x: number): void {
  defined(entityOf(game, name).get(RigidBody)).desiredVelocity = { x, z: 0 }
}

describe('characters that cross', () => {
  const cross = async (first: string[], second: string[]) => {
    const fixture = await physicsFixture([
      FLOOR,
      walker('A', [-2, STAND, 0], { layer: 'a', passesThrough: first }),
      walker('B', [2, STAND, 0], { layer: 'b', passesThrough: second }),
    ])
    walk(fixture.game, 'A', 2)
    walk(fixture.game, 'B', -2)
    fixture.step(120)
    return fixture.game
  }

  it.each<[string, string[], string[]]>([
    ['the first', ['b'], []],
    ['the second', [], ['a']],
    ['both', ['b'], ['a']],
  ])('go through each other when %s names the other', async (_who, first, second) => {
    const game = await cross(first, second)

    expect(at(game, 'A').x).toBeCloseTo(2, 1)
    expect(at(game, 'B').x).toBeCloseTo(-2, 1)
    expect(at(game, 'A').y).toBeCloseTo(STAND, 1)
  })

  it('block each other without the field', async () => {
    const game = await cross([], [])

    expect(at(game, 'B').x - at(game, 'A').x).toBeGreaterThan(0.75)
  })

  it.each<[string, SceneEntityJson, number]>([
    ['a wall', wall(2), 1.5],
    ['a third that it does not name', walker('Third', [2, STAND, 0], { layer: 'cat' }), 1.2],
  ])('still stop against %s', async (_what, obstacle, stop) => {
    const { game, step } = await physicsFixture([FLOOR, walker('Dog', [-2, STAND, 0], { layer: 'dog', passesThrough: ['people'] }), obstacle])
    walk(game, 'Dog', 2)

    step(180)

    expect(at(game, 'Dog').x).toBeCloseTo(stop, 1)
  })
})

describe('ground, steps and overlaps of a character that goes through', () => {
  it.each<[string, string[], number]>([
    ['falls to the floor through', ['other'], STAND],
    ['stands on', [], 1 + STAND],
  ])('%s another character under it', async (_what, passesThrough, height) => {
    const other = moving('Other', [0, 0.52, 0], { props: { size: [2, 1, 2], layer: 'other' }, rigid: { type: 'kinematic' } })
    const { game, step } = await physicsFixture([FLOOR, other, walker('Hero', [0, 1 + STAND, 0], { passesThrough })])

    step(60)

    expect(at(game, 'Hero').y).toBeCloseTo(height, 1)
  })

  it.each<[string, string[], boolean]>([
    ['does not climb', ['prop'], false],
    ['climbs', [], true],
  ])('%s a low step of a layer it names or not', async (_what, passesThrough, climbs) => {
    const ledge = solid('Ledge', [0, 0.1, 0], { size: [1, 0.2, 2], layer: 'prop' })
    const { game, step } = await physicsFixture([FLOOR, ledge, walker('Hero', [-2, STAND, 0], { passesThrough })])
    walk(game, 'Hero', 2)
    let highest = 0

    for (let frame = 0; frame < 120; frame += 1) {
      step(1)
      highest = Math.max(highest, at(game, 'Hero').y)
    }

    // Climbing costs a little of the way.
    expect(at(game, 'Hero').x).toBeGreaterThan(1.5)
    expect(highest > STAND + 0.1).toBe(climbs)
  })
})

describe('a character that appears in, or goes through, what it names', () => {
  it.each<[string, string, boolean]>([
    ['is not pushed out of', 'prop', false],
    ['is pushed out of', 'default', true],
  ])('%s a fixed solid it appears inside of, of layer %s', async (_what, layer, pushed) => {
    const block = solid('Block', [0.4, 1, 0], { size: [1, 2, 1], layer })
    const { game, step } = await physicsFixture([FLOOR, block, walker('Hero', [0, STAND, 0], { layer: 'hero', passesThrough: ['prop'] })])

    step(30)

    expect(Math.abs(at(game, 'Hero').x) > 0.2).toBe(pushed)
  })

  it('goes through walls with "*"', async () => {
    const { game, step } = await physicsFixture([walker('Ghost', [-2, STAND, 0], { passesThrough: ['*'] }), wall(0)], FLOATING)
    walk(game, 'Ghost', 2)

    step(120)

    expect(at(game, 'Ghost').x).toBeCloseTo(2, 1)
  })

  it('goes through floors with "*"', async () => {
    const { game, step } = await physicsFixture([FLOOR, walker('Ghost', [0, STAND, 0], { passesThrough: ['*'] })])

    step(60)

    expect(at(game, 'Ghost').y).toBeLessThan(-2)
  })
})

describe('dynamic bodies that go through', () => {
  it.each<[string, SceneEntityJson]>([
    ['a fixed solid', solid('Shelf', [0, 0.2, 0], { size: [2, 0.4, 2], passesThrough: ['crate'] })],
    ['a kinematic body', moving('Shelf', [0, 0.22, 0], { props: { size: [2, 0.4, 2], passesThrough: ['crate'] }, rigid: { type: 'kinematic' } })],
  ])('fall through %s that lets them, and rest on the floor', async (_what, shelf) => {
    const { game, step } = await physicsFixture([FLOOR, shelf, moving('Crate', [0, 3, 0], { props: { layer: 'crate' } })])

    step(180)

    expect(at(game, 'Crate').y).toBeCloseTo(0.5, 1)
  })

  it.each<[string, string[], boolean]>([
    ['leaves', ['crate'], false],
    ['pushes out', [], true],
  ])('Rapier %s a box that a query finds overlapping before the first step', async (_what, passesThrough, pushed) => {
    const table = solid('Table', [0, 0.5, 0], { size: [2, 1, 2], passesThrough })
    const { game, step } = await physicsFixture([table, moving('Crate', [0.9, 0.5, 0], { props: { layer: 'crate' } })], FLOATING)

    game.query.ray({ x: 10, y: 10, z: 10 }, { x: 0, y: -1, z: 0 }, 50)
    step(30)

    expect(at(game, 'Crate').x > 1).toBe(pushed)
  })
})

describe('characters and moving boxes that go through dynamic bodies', () => {
  it.each<[string, Props, Props]>([
    ['the character names the box', { layer: 'dog', passesThrough: ['crate'] }, { layer: 'crate' }],
    ['the box names the character', { layer: 'dog' }, { layer: 'crate', passesThrough: ['dog'] }],
  ])('are not pushed by a character that walks through them when %s', async (_who, dog, crate) => {
    const { game, step } = await physicsFixture([FLOOR, walker('Dog', [-2, STAND, 0], dog), moving('Crate', [0, 0.5, 0], { props: crate })])
    walk(game, 'Dog', 2)

    step(120)

    expect(at(game, 'Dog').x).toBeCloseTo(2, 1)
    expect(at(game, 'Dog').y).toBeCloseTo(STAND, 1)
    expect(at(game, 'Crate').x).toBeCloseTo(0, 3)
  })

  it('do not push, moving, another that names them', async () => {
    const { game, step } = await physicsFixture(
      [moving('A', [-2, 0.5, 0], { props: { layer: 'a' }, rigid: { velocity: [2, 0, 0] } }), moving('B', [0, 0.5, 0], { props: { passesThrough: ['a'] } })],
      FLOATING,
    )

    step(120)

    expect(at(game, 'A').x).toBeCloseTo(2, 1)
    expect(at(game, 'B').x).toBeCloseTo(0, 3)
  })
})

describe('the field and the layer changed while the game runs', () => {
  it.each<[string, (game: Game) => void, (game: Game) => void]>([
    ['passesThrough', (game) => void (colliderOf(game, 'Dog').passesThrough = ['prop']), (game) => void (colliderOf(game, 'Dog').passesThrough = [])],
    ['layer', (game) => void (colliderOf(game, 'Wall').layer = 'ghost'), (game) => void (colliderOf(game, 'Wall').layer = 'default')],
  ])('%s lets a stopped character through, and stops it again when undone', async (field, change, undo) => {
    const passesThrough = field === 'layer' ? ['ghost'] : []
    const { game, step } = await physicsFixture([FLOOR, walker('Dog', [-2, STAND, 0], { layer: 'dog', passesThrough }), wall(0, field === 'layer' ? {} : { layer: 'prop' })])
    walk(game, 'Dog', 2)
    step(120)
    expect(at(game, 'Dog').x).toBeCloseTo(-0.5, 1)

    change(game)
    step(90)
    expect(at(game, 'Dog').x).toBeGreaterThan(1.5)

    undo(game)
    walk(game, 'Dog', -2)
    step(120)
    expect(at(game, 'Dog').x).toBeCloseTo(0.5, 1)
  })
})

describe('a sleeping box when the field changes', () => {
  const sleeping = (game: Game, name: string): boolean => defined(worldOf(game).recordOf(entityOf(game, name))).body.isSleeping()

  it('wakes a box asleep on a table that starts to let it through', async () => {
    const { game, step } = await physicsFixture([FLOOR, solid('Table', [0, 0.5, 0], { size: [2, 1, 2] }), moving('Crate', [0, 1.5, 0], { props: { layer: 'crate' } })])
    step(240)
    expect(sleeping(game, 'Crate')).toBe(true)

    colliderOf(game, 'Table').passesThrough = ['crate']
    step(120)

    expect(at(game, 'Crate').y).toBeCloseTo(0.5, 1)
  })

  it('wakes a box asleep inside a table, the only one with the field, when the table empties it', async () => {
    const table = solid('Table', [0, 0.5, 0], { size: [2, 1, 2], passesThrough: ['crate'] })
    const { game, step } = await physicsFixture([FLOOR, table, moving('Crate', [0.9, 0.5, 0], { props: { layer: 'crate' } })])
    step(240)
    expect(sleeping(game, 'Crate')).toBe(true)
    expect(at(game, 'Crate').x).toBeCloseTo(0.9, 2)

    colliderOf(game, 'Table').passesThrough = []
    step(120)

    const { x, y } = at(game, 'Crate')
    expect(x > 1.3 || y > 1.3).toBe(true)
  })
})

/** Makes the entity's solid Collider a platform that travels at `velocity` for as long as it is not blocked. */
function glide(game: Game, name: string, [vx, vy, vz]: Vec): void {
  registerPlatformMotion(colliderOf(game, name), {
    prepare: ({ x, y, z }, dt) => ({ destinations: [{ x: x + vx * dt, y: y + vy * dt, z: z + vz * dt }], commit: () => {} }),
    inspect: () => null,
  })
}

describe('a moving platform and a body that goes through it', () => {
  it('does not push it nor stop for it, and still pushes the others', async () => {
    const { game, step } = await physicsFixture([
      FLOOR,
      solid('Pusher', [-3, 1.02, 0], { size: [0.5, 2, 4], layer: 'deck' }),
      walker('Ghost', [-1, STAND, -1.5], { passesThrough: ['deck'] }),
      walker('Solid', [-1, STAND, 1.5]),
    ])
    glide(game, 'Pusher', [2, 0, 0])

    step(120)

    expect(at(game, 'Pusher').x).toBeCloseTo(1, 1)
    expect(at(game, 'Ghost').x).toBeCloseTo(-1, 3)
    expect(at(game, 'Solid').x).toBeGreaterThan(1.5)
  })

  it('does not carry it, and still carries the others', async () => {
    const { game, step } = await physicsFixture([
      FLOOR,
      solid('Deck', [0, 0.2, 0], { size: [4, 0.4, 4], layer: 'deck' }),
      walker('Ghost', [0, 0.4 + STAND, -1], { passesThrough: ['deck'] }),
      walker('Rider', [0, 0.4 + STAND, 1]),
    ])
    glide(game, 'Deck', [1, 0, 0])

    step(60)

    expect(at(game, 'Rider').x).toBeCloseTo(1, 1)
    expect(at(game, 'Ghost').x).toBeCloseTo(0, 3)
    expect(at(game, 'Ghost').y).toBeCloseTo(STAND, 1)
  })
})

describe('a moving platform and a passenger that goes through what is in its way', () => {
  it.each<[string, string[], boolean]>([
    ['goes on with', ['ghost'], true],
    ['stops for', [], false],
  ])('%s a passenger carried against a ceiling', async (_what, passesThrough, rises) => {
    const { game, step } = await physicsFixture([
      solid('Deck', [0, 0.2, 0], { size: [4, 0.4, 4] }),
      solid('Ceiling', [0, 3, 0], { size: [2, 0.2, 2], layer: 'ghost' }),
      walker('Rider', [0, 0.4 + STAND, 0], { layer: 'rider', passesThrough }),
    ])
    glide(game, 'Deck', [0, 1, 0])

    step(120)

    expect(at(game, 'Deck').y > 2).toBe(rises)
  })
})

describe('navigation of a mover that goes through', () => {
  const scene = async () => {
    const fixture = await physicsFixture([
      FLOOR,
      solid('Passable', [3, 0.5, 0], { layer: 'prop' }),
      solid('Block', [-3, 0.5, 0]),
      walker('Hero', [0, STAND, 0], { layer: 'hero', passesThrough: ['prop'] }),
    ])
    fixture.step(5)
    return { terrain: worldOf(fixture.game).navigationTerrain(), hero: entityOf(fixture.game, 'Hero') }
  }

  it('finds room where only a body it goes through is', async () => {
    const { terrain, hero } = await scene()
    const probe = defined(terrain.maneuverProbe(hero))

    expect(probe.clear({ x: 3, y: STAND, z: 0 })).toBe(true)
    expect(probe.clear({ x: -3, y: STAND, z: 0 })).toBe(false)
  })

  it('takes no body it goes through for footing', async () => {
    const { terrain, hero } = await scene()
    const footing = (x: number): boolean => terrain.walkFooting(hero, { at: { x, y: 1 + STAND, z: 0 }, feet: 1.02, radius: 0.4, height: 1.8 })

    expect(footing(3)).toBe(false)
    expect(footing(-3)).toBe(true)
  })
})
