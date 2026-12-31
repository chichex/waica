// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { RigidBody } from '../components/rigid-body.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'

// Issue #459: an idle kinematic body that overlapped a wall (a spawn, a
// teleport or a save partly inside something solid) stayed in it until it
// walked out.

use3dTestEnvironment()

type Point = [number, number, number]
type Props = Record<string, unknown>

/** Where the walker's centre rests on the floor: half its height, and twice the controller's skin of 0.01. */
const REST = 0.92
/** The farthest from a wall's face a body that got out of it ends: the skin, and as much again. */
const NEAR = 0.02

/** A kinematic capsule of radius 0.4 and height 1.8, its centre at `position`. */
function walker(position: Point, collider: Props = {}, rigid: Props = {}): SceneEntityJson {
  return {
    name: 'Walker',
    position,
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, ...collider } },
      { type: 'RigidBody', props: { type: 'kinematic', ...rigid } },
    ],
  }
}

/** A fixed box centred there; `props` are its Collider's. */
const box = (name: string, position: Point, props: Props): SceneEntityJson => ({ name, position, components: [{ type: 'Collider', props }] })

/** What fills x from `west` to `east`, 8 long, standing on the floor: the west face of a wall is at `west`. */
const wall = (west: number, east: number, height = 3): SceneEntityJson =>
  box(`Wall ${west}`, [(west + east) / 2, height / 2, 0], { size: [east - west, height, 8] })
const WALL = wall(1, 2)

const entityOf = (fixture: PhysicsFixture) => defined(fixture.game.find('Walker'))
const bodyOf = (fixture: PhysicsFixture): RigidBody => defined(entityOf(fixture).get(RigidBody))

/** The walker's position after each of the next `steps` steps. */
function trace(fixture: PhysicsFixture, steps: number): Point[] {
  return Array.from({ length: steps }, () => {
    fixture.step(1)
    const { x, y, z } = entityOf(fixture).position
    return [x, y, z]
  })
}

/**
 * Where the walker is after 5 steps, having checked it stays there for 120
 * more: exactly on x and z, and within the 0.0001 its height always varied by
 * on the ground, which its snap measures again on every step (ADR 0057).
 */
function settled(fixture: PhysicsFixture): Point {
  const [x, y, z] = defined(trace(fixture, 5)[4])
  for (const position of trace(fixture, 120)) expect(position).toEqual([x, expect.closeTo(y, 3), z])
  return [x, y, z]
}

/** Checks that the walker stays exactly where it started, on every axis. */
function expectHeld(fixture: PhysicsFixture, start: Point): void {
  for (const position of trace(fixture, 60)) expect(position).toEqual(start.map(Math.fround))
}

/** Checks a centre is a radius of 0.4 west of (or behind) a wall's `face`, no farther from it than `NEAR`. */
function expectOutOf(face: number, centre: number): void {
  expect(centre + 0.4).toBeLessThanOrEqual(face)
  expect(centre + 0.4).toBeGreaterThan(face - NEAR)
}

describe('an idle kinematic body that starts inside a wall gets out of it (issue #459)', () => {
  it.each<[string, SceneEntityJson, boolean]>([
    ['a capsule', walker([0.65, REST, 0]), true],
    ['a capsule authored exactly on the floor', walker([0.65, 0.9, 0]), true],
    ['a capsule whose origin is at its feet', walker([0.65, 0.02, 0], { offset: [0, 0.9, 0] }), true],
    ['a box', walker([0.65, REST, 0], { shape: 'box', size: [0.8, 1.8, 0.8] }), true],
    ['a capsule in the air without gravity', walker([0.65, 2, 0], {}, { gravityScale: 0 }), false],
  ])('%s, showing no speed, and stays still', async (_name, body, grounded) => {
    const fixture = await physicsFixture([FLOOR, WALL, body])
    for (let step = 0; step < 5; step += 1) {
      fixture.step(1)
      expect(bodyOf(fixture).linearVelocity).toMatchObject({ x: 0, z: 0 })
    }

    const [x, , z] = settled(fixture)

    expectOutOf(1, x)
    expect(z).toBeCloseTo(0, 4)
    expect(bodyOf(fixture).grounded).toBe(grounded)
  })

  it('after a teleport into it', async () => {
    const fixture = await physicsFixture([FLOOR, WALL, walker([-3, REST, 0])])
    fixture.step(10)

    entityOf(fixture).position.set(0.65, REST, 0)

    expectOutOf(1, settled(fixture)[0])
  })

  it.each([0.3, 0.5])('from %s inside, by the face it is nearest to', async (depth) => {
    const fixture = await physicsFixture([FLOOR, WALL, walker([0.6 + depth, REST, 0])])

    expectOutOf(1, settled(fixture)[0])
  })

  it.each<[string, Props, Props]>([
    ['its mask does not name', { layer: 'player', collidesWith: ['enemy'] }, {}],
    ['neither mask names', { layer: 'player', collidesWith: ['enemy'] }, { collidesWith: ['default'] }],
  ])('of a layer %s, since that wall stops its walk too', async (_name, own, others) => {
    const fixture = await physicsFixture([FLOOR, box('Wall', [1.5, 1.5, 0], { size: [1, 3, 8], ...others }), walker([0.65, REST, 0], own)])

    expectOutOf(1, settled(fixture)[0])
  })
})

describe('the way out of more than one wall (issue #459)', () => {
  it('leaves a corner by both walls, no farther than it needs', async () => {
    const fixture = await physicsFixture([FLOOR, WALL, box('Side', [0, 1.5, 1.5], { size: [8, 3, 1] }), walker([0.7, REST, 0.8])])

    const [x, , z] = settled(fixture)

    expectOutOf(1, x)
    expectOutOf(1, z)
  })

  // Two stretches of one wall, 1 thick, their face at z = 0 and their joint at x = 0. From just inside the
  // face, the nearest side of each one is the joint: out of one is into the other.
  const stretches = [box('East', [2, 1.5, -0.5], { size: [4, 3, 1] }), box('West', [-2, 1.5, -0.5], { size: [4, 3, 1] })]

  it.each([
    [0.02, 0.2],
    [0.02, -0.1],
    [-0.1, -0.05],
    [-0.1, -0.15],
    [-0.15, -0.15],
    [0.3, -0.1],
  ])('leaves the joint of two aligned stretches straight out from (%s, %s)', async (x, z) => {
    const fixture = await physicsFixture([FLOOR, ...stretches, walker([x, REST, z])])

    const [outX, , outZ] = settled(fixture)

    expectOutOf(0, -outZ)
    expect(outX).toBeCloseTo(x, 3)
  })
})

describe('a thin or low wall (issue #459)', () => {
  it('is left by the side the centre is on', async () => {
    const west = await physicsFixture([FLOOR, wall(1, 1.1), walker([0.95, REST, 0])])
    expectOutOf(1, settled(west)[0])

    const east = await physicsFixture([FLOOR, wall(1, 1.1), walker([1.15, REST, 0])])
    expectOutOf(-1.1, -settled(east)[0])
  })

  it('is not left by its other side when that one is blocked', async () => {
    const start: Point = [1.15, REST, 0]

    expectHeld(await physicsFixture([FLOOR, wall(1, 1.1), wall(1.6, 2.6), walker(start)]), start)
  })

  it.each([0.8, 1.5])('is left sideways, not climbed, when it is %s tall and the centre is in or over it', async (height) => {
    const fixture = await physicsFixture([FLOOR, wall(1, 1.1, height), walker([1.04, 0.9, 0])])

    const [x, y] = settled(fixture)

    expectOutOf(1, x)
    expect(y).toBeCloseTo(REST, 3)
  })

  it.each([[0.8, 3], [1.5, 1.5], [1.5, 3]])('is not climbed when it is %s tall and one %s tall blocks the way out', async (height, other) => {
    const start: Point = [1.04, 0.9, 0]

    expectHeld(await physicsFixture([FLOOR, wall(1, 1.1, height), wall(-0.4, 0.6, other), walker(start)]), start)
  })
})

/** The lowest height the walker had in 4 steps after a teleport to `position`, and where it ended. */
function teleported(fixture: PhysicsFixture, position: Point): { lowest: number; end: Point } {
  entityOf(fixture).position.set(...position)
  const path = trace(fixture, 4)
  return { lowest: Math.min(...path.map(([, y]) => y)), end: defined(path[3]) }
}

/** `count` numbers from `from`, `step` apart. */
const range = (from: number, step: number, count: number): number[] => Array.from({ length: count }, (_, index) => from + index * step)

describe('the ground of a body that starts inside something (issue #459)', () => {
  it.each([
    ['a thick floor', FLOOR],
    ['a thin floor', box('Floor', [0, -0.025, 0], { size: [40, 0.05, 40] })],
  ])('is never passed on the way out of a wall: %s', async (_name, floor) => {
    const fixture = await physicsFixture([floor, WALL, walker([-3, REST, 0])])
    const starts: [number, number][] = [[0.65, REST], [0.65, 0.9], [0.8, 0.8], [0.65, 0.5]]
    for (const [z, [x, y]] of range(-3.25, 0.05, 131).flatMap((at) => starts.map((start) => [at, start] as const))) {
      const { lowest, end } = teleported(fixture, [x, y, z])
      expect(lowest).toBeGreaterThan(Math.min(y, REST) - 0.0005)
      expectOutOf(1, end[0])
      expect(end.slice(1)).toEqual([expect.closeTo(REST, 3), expect.closeTo(z, 2)])
    }
  })

  it('stays under a body beside a wall that leans over it, whether it gets out or not', async () => {
    const leaning = { ...box('Wall', [1.5, 1.5, 0], { size: [1, 4, 8] }), rotation: [0, 0, 20] as Point }
    const fixture = await physicsFixture([FLOOR, leaning, walker([-3, REST, 0])])
    for (const at of range(0, 0.025, 41)) expect(teleported(fixture, [at, REST, at]).lowest).toBeGreaterThan(REST - 0.0005)
  })

  // The blank third-person scene's ground, and the 6561 positions where ADR 0057 found Rapier's contact query misreading it.
  const GROUND = box('Ground', [0, -0.5, 0], { size: [24, 1, 24] })
  const TILES = range(-10, 4, 6).flatMap((x) => range(-10, 4, 6).map((z) => box(`Tile ${x} ${z}`, [x, -0.5, z], { size: [4, 1, 4] })))

  it.each<[string, SceneEntityJson[], number]>([
    ['0.9 into one box', [GROUND], 0],
    ['0.9 into tiles', TILES, 0],
    ['1 into tiles, its centre in them', TILES, -0.1],
  ])('lifts a body sunk only in it, and never moves it sideways: %s', async (_name, ground, y) => {
    const fixture = await physicsFixture([...ground, walker([0, REST, 0])])
    for (const [x, z] of range(-10, 0.25, 81).flatMap((column) => range(-10, 0.25, 81).map((row) => [column, row] as const))) {
      expect(teleported(fixture, [x, y, z]).end).toEqual([expect.closeTo(x, 3), expect.closeTo(REST, 3), expect.closeTo(z, 3)])
    }
  })
})

describe('a body with no way out stays exactly where it is (issue #459)', () => {
  const tomb = (size: number): SceneEntityJson => box('Tomb', [0, 2, 0], { size: [size, 4, size] })

  it.each<[string, SceneEntityJson[], Point]>([
    ['between two walls it is as deep in', [FLOOR, wall(-1.35, -0.35), wall(0.35, 1.35)], [0, 0.9, 0]],
    ['between two walls it is not as deep in', [FLOOR, wall(-1.2, -0.2), wall(0.35, 1.35)], [0, REST, 0]],
    ['between two walls in the air', [wall(-1.35, -0.35), wall(0.35, 1.35)], [0, 1.5, 0]],
    ['buried in a box on the floor', [FLOOR, tomb(6)], [0, REST, 0]],
    ['buried in a box in the air', [tomb(6)], [0.5, 2, 0]],
    ['buried in a flat box', [tomb(20)], [0, 2, 0]],
  ])('%s', async (_name, solids, start) => {
    expectHeld(await physicsFixture([...solids, walker(start)]), start)
  })
})

describe('a body that asks to move is moved as before (issue #459)', () => {
  it.each<[string, (body: RigidBody) => void]>([
    ['its desired velocity', (body) => (body.desiredVelocity = { x: 0, z: 1 })],
    ['a displacement', (body) => body.displace({ x: 0, z: 1 / 60 })],
  ])('along the wall it is in by %s, and gets out once it stops', async (_name, ask) => {
    const fixture = await physicsFixture([FLOOR, WALL, walker([0.65, REST, 0])])
    for (let step = 0; step < 30; step += 1) {
      ask(bodyOf(fixture))
      fixture.step(1)
    }
    const { x, z } = entityOf(fixture).position
    expect([x, z]).toEqual([expect.closeTo(0.65, 1), expect.closeTo(0.5, 1)])
    expect(x).toBeGreaterThan(0.62)

    bodyOf(fixture).desiredVelocity = { x: 0, z: 0 }

    expectOutOf(1, settled(fixture)[0])
  })

  it('and not by a displacement too short to be a move: it gets out', async () => {
    const fixture = await physicsFixture([FLOOR, WALL, walker([0.65, REST, 0])])
    for (let step = 0; step < 5; step += 1) {
      bodyOf(fixture).displace({ x: 5e-6, z: 5e-6 })
      fixture.step(1)
    }

    expectOutOf(1, entityOf(fixture).position.x)
  })

})

describe('a rise is not lost to the wall the body is in (issue #459)', () => {
  it('with a way out: it rises as before and gets out on its way down', async () => {
    const fixture = await physicsFixture([FLOOR, WALL, walker([0.65, REST, 0])])
    bodyOf(fixture).desiredVelocity = { x: 0, z: 1 }
    fixture.step(10)
    const start = entityOf(fixture).position.y

    bodyOf(fixture).linearVelocity = { x: 0, y: 6, z: 0 }
    fixture.step(5)
    expect(entityOf(fixture).position.y).toBeGreaterThan(start + 0.4)
    expect(entityOf(fixture).position.x).toBeGreaterThan(0.64)
    fixture.step(90)

    expectOutOf(1, settled(fixture)[0])
    expect(bodyOf(fixture).grounded).toBe(true)
  })

  it('with none: it jumps', async () => {
    const fixture = await physicsFixture([FLOOR, wall(1, 1.1, 1.5), wall(-0.4, 0.6), walker([1.04, 0.9, 0])])
    fixture.step(5)

    expect(bodyOf(fixture).jump(6)).toBe(true)
    fixture.step(5)

    expect(entityOf(fixture).position.y).toBeGreaterThan(0.9 + 0.4)
  })
})

describe('what pushes no body out (issue #459)', () => {
  const props = { size: [1, 3, 8] }
  const solid = { type: 'Collider', props }
  const kinematic = { type: 'RigidBody', props: { type: 'kinematic', gravityScale: 0 } }

  it.each<[string, SceneEntityJson[]]>([
    ['a sensor', [box('Zone', [1.5, 1.5, 0], { ...props, sensor: true })]],
    ['another kinematic body', [{ name: 'Other', position: [1.5, 1.5, 0], components: [solid, kinematic] }]],
    ['a solid another body carries', [
      { name: 'Other', position: [9, 1.5, 0], components: [{ type: 'Collider' }, kinematic] },
      { name: 'Shield', parent: 'Other', position: [-7.5, 0, 0], components: [solid] },
    ]],
    ['a solid its own body carries', [
      { name: 'Arm', parent: 'Walker', components: [] },
      { name: 'Blade', parent: 'Arm', position: [0.4, 0, 0], components: [{ type: 'Collider', props: { size: [0.2, 0.5, 0.2] } }] },
    ]],
  ])('%s', async (_name, others) => {
    const fixture = await physicsFixture([FLOOR, walker([0.65, REST, 0]), ...others])

    fixture.step(60)

    const { x, z } = entityOf(fixture).position
    expect([x, z]).toEqual([expect.closeTo(0.65, 2), expect.closeTo(0, 2)])
  })
})

describe('an idle body that overlaps nothing keeps its position (issue #459)', () => {
  const RAMP: SceneEntityJson = { ...box('Ramp', [2, 1.5, 0], { size: [8, 1, 8] }), rotation: [0, 0, 30] }

  it.each<[string, SceneEntityJson[], Point]>([
    ['far from everything', [], [0, REST, 0]],
    ['with a wall 0.0001 away', [WALL], [0.5999, REST, 0]],
    ['with a wall right at its side', [WALL], [0.6, REST, 0]],
    ['on a 30-degree ramp', [RAMP], [2, 3.1, 0]],
    ['on the edge of a step', [box('Step', [1, 0.15, 0], { size: [2, 0.3, 4] })], [-0.1, 1.22, 0]],
  ])('%s', async (_name, solids, start) => {
    const [x, , z] = settled(await physicsFixture([FLOOR, ...solids, walker(start)]))

    expect([x, z]).toEqual([expect.closeTo(start[0], 3), expect.closeTo(start[2], 3)])
  })

  it('falls as before with its head in a ceiling and no floor near', async () => {
    const fixture = await physicsFixture([box('Ceiling', [0, 3.35, 0], { size: [4, 1, 4] }), walker([0, 2, 0])])

    fixture.step(60)

    const { x, y, z } = entityOf(fixture).position
    expect([x, z]).toEqual([expect.closeTo(0, 3), expect.closeTo(0, 3)])
    expect(y).toBeLessThan(-2.5)
  })
})

it('the same overlaps give exactly the same positions twice (ADR 0028, issue #459)', async () => {
  const run = async (): Promise<Point[]> => {
    const fixture = await physicsFixture([FLOOR, WALL, box('Side', [0, 1.5, 1.5], { size: [8, 3, 1] }), walker([0.9, 0.6, 0.85])])
    return trace(fixture, 60)
  }

  expect(await run()).toEqual(await run())
})
