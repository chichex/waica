// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, physicsFixture, worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { box, entityOf, expectHeld, expectOutOf, REST, settled, trace, wall, WALL, walker, type Point } from './test-character-overlap.js'

// Issue #459: what a body that gets out of a wall never does: climb a low
// wall, sink into or rise off its ground, or move when no way is clear.

use3dTestEnvironment()

describe('a wall lower than the body (issue #459)', () => {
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

  it.each([0.8, 1.5])('is not climbed where two of them, %s tall, cross under the centre', async (height) => {
    const start: Point = [1.04, 0.9, 0.04]
    // The second one runs west from x = 1.1, between z = 0 and 0.1.
    const corner = [FLOOR, wall(1, 1.1, height), box('Cross', [-0.9, height / 2, 0.05], { size: [4, height, 0.1] })]

    const [x, y, z] = settled(await physicsFixture([...corner, walker(start)]))
    expectOutOf(1, x)
    expectOutOf(0, z)
    expect(y).toBeCloseTo(REST, 3)

    expectHeld(await physicsFixture([...corner, wall(-0.4, 0.6), walker(start)]), start)
  })

  it('is not climbed by a body sunk 0.4 into the floor too', async () => {
    const start: Point = [1.04, 0.5, 0]

    const [x, y] = settled(await physicsFixture([FLOOR, wall(1, 1.1, 0.8), walker(start)]))
    expectOutOf(1, x)
    expect(y).toBeCloseTo(REST, 3)

    expectHeld(await physicsFixture([FLOOR, wall(1, 1.1, 0.8), wall(-0.4, 0.6), walker(start)]), start)
  })

  it('is climbed as before when it is no taller than a step', async () => {
    const [x, y] = settled(await physicsFixture([FLOOR, wall(1, 1.1, 0.2), walker([1.04, 0.9, 0])]))

    expect([x, y]).toEqual([expect.closeTo(1.04, 3), expect.closeTo(REST + 0.2, 3)])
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

describe('the ground under a body that gets out of a wall (issue #459)', () => {
  it.each([
    ['a thick floor', FLOOR],
    ['a thin floor', box('Floor', [0, -0.025, 0], { size: [40, 0.05, 40] })],
  ])('is never passed: %s', async (_name, floor) => {
    const fixture = await physicsFixture([floor, WALL, walker([-3, REST, 0])])
    const starts: [number, number][] = [[0.65, REST], [0.65, 0.9], [0.8, 0.8], [0.65, 0.5]]
    for (const [z, [x, y]] of range(-3.25, 0.05, 131).flatMap((at) => starts.map((start) => [at, start] as const))) {
      const { lowest, end } = teleported(fixture, [x, y, z])
      expect(lowest).toBeGreaterThan(Math.min(y, REST) - 0.0005)
      expectOutOf(1, end[0])
      expect(end.slice(1)).toEqual([expect.closeTo(REST, 3), expect.closeTo(z, 2)])
    }
  })

  it('stays under it beside a wall that leans over it, whether it gets out or not', async () => {
    const leaning = { ...box('Wall', [1.5, 1.5, 0], { size: [1, 4, 8] }), rotation: [0, 0, 20] as Point }
    const fixture = await physicsFixture([FLOOR, leaning, walker([-3, REST, 0])])
    for (const at of range(0, 0.025, 41)) expect(teleported(fixture, [at, REST, at]).lowest).toBeGreaterThan(REST - 0.0005)
  })

  it('is not a body its centre is inside of: it leaves the wall without rising', async () => {
    const pillar: SceneEntityJson = {
      name: 'Pillar',
      position: [0.65, 2, 0],
      components: [{ type: 'Collider', props: { size: [0.1, 4, 0.1] } }, { type: 'RigidBody', props: { gravityScale: 0, mass: 500 } }],
    }
    const path = trace(await physicsFixture([FLOOR, WALL, pillar, walker([0.65, REST, 0])]), 5)

    expectOutOf(1, defined(path[0])[0])
    for (const [, y] of path) expect(y).toBeLessThan(REST + 0.05)
  })
})

describe('a body sunk only in its ground (issue #459)', () => {
  // The blank third-person scene's ground, and the 6561 positions where ADR 0057 found Rapier's contact query misreading it.
  const GROUND = box('Ground', [0, -0.5, 0], { size: [24, 1, 24] })
  const TILES = range(-10, 4, 6).flatMap((x) => range(-10, 4, 6).map((z) => box(`Tile ${x} ${z}`, [x, -0.5, z], { size: [4, 1, 4] })))

  it.each<[string, SceneEntityJson[], number]>([
    ['0.9 into one box', [GROUND], 0],
    ['0.9 into tiles', TILES, 0],
    ['1 into tiles, its centre in them', TILES, -0.1],
  ])('is lifted out of it, and never moved sideways: %s', async (_name, ground, y) => {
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

  it.each<[string, SceneEntityJson[]]>([
    ['with room behind it', []],
    ['against another wall', [wall(-1.05, -0.05)]],
  ])('beside a crate in its way, which it does not push: %s', async (_name, behind) => {
    const crate = { name: 'Crate', position: [0.1, 0.25, 0] as Point, components: [{ type: 'Collider', props: { size: [0.28, 0.5, 0.5] } }, { type: 'RigidBody' }] }
    const fixture = await physicsFixture([FLOOR, WALL, ...behind, crate, walker([0.65, REST, 0])])

    expectHeld(fixture, [0.65, REST, 0])

    const { x, z } = defined(fixture.game.find('Crate')).position
    expect([x, z]).toEqual([expect.closeTo(0.1, 3), expect.closeTo(0, 3)])
  })

  it('too deep in a wall that leans over it and in another one, asking Rapier only about finite places', async () => {
    const leaning = { ...box('Leaning', [1.1, 1.5, 0], { size: [3, 6, 8] }), rotation: [0, 0, 30] as Point }
    const fixture = await physicsFixture([FLOOR, leaning, box('Side', [0, 1.5, 0.85], { size: [8, 3, 1] }), walker([0, REST, 0])])
    const cast = vi.spyOn(worldOf(fixture.game).R.Collider.prototype, 'castShape')

    expectHeld(fixture, [0, REST, 0])

    const places = cast.mock.calls.map(([, , place]) => place)
    cast.mockRestore()
    expect(places.length).toBeGreaterThan(0)
    expect(places.filter(({ x, z }) => !Number.isFinite(x) || !Number.isFinite(z))).toEqual([])
  })
})
