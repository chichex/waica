// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { ExtraColliderShape } from '../components/collider-shapes.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, physicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { bodyOf, box, entityOf, expectOutOf, REST, settled, walker, WALL, type Point } from './test-character-overlap.js'

// Issue #472, ADR 0072: a kinematic body walks with its Collider's own shape
// alone, and gets out of a wall that is made of several.

use3dTestEnvironment()

/** One at its side, wider than its own shape, and one under its centre that reaches below its feet. */
const EXTRAS: ExtraColliderShape[] = [
  { size: [0.4, 0.4, 0.4], offset: [0.8, 0.3, 0] },
  { shape: 'cylinder', radius: 0.2, height: 0.6, offset: [0, -0.9, 0] },
]

/** The path of a walker that walks east for `steps`, with its extra shapes or without: its position and whether it stands, step by step. */
async function path(level: SceneEntityJson[], { start = [0, REST, 0], speed = 3, steps = 90, shapes }: { start?: Point; speed?: number; steps?: number; shapes: ExtraColliderShape[] }) {
  const fixture = await physicsFixture([FLOOR, ...level, walker(start, { shapes })])
  bodyOf(fixture).desiredVelocity = { x: speed, z: 0 }
  return Array.from({ length: steps }, () => {
    fixture.step(1)
    return [...entityOf(fixture).position.toArray(), bodyOf(fixture).grounded]
  })
}

describe('a walker with extra shapes', () => {
  it.each<[string, SceneEntityJson[], { start?: Point; speed?: number; end: Point }]>([
    ['a level floor', [], { end: [4.5, REST, 0] }],
    ['a wall that stops it', [box('Wall', [2.5, 1.5, 0], { size: [1, 3, 8] })], { end: [1.59, REST, 0] }],
    ['a step it climbs', [box('Step', [7, 0.15, 0], { size: [10, 0.3, 4] })], { speed: 6, end: [8.85, 0.3 + REST, 0] }],
    ['a wall it gets out of', [WALL], { start: [0.65, REST, 0], speed: 0, end: [0.59, REST, 0] }],
    ['a floor it falls to', [], { start: [0, 3, 0], speed: 0, end: [0, REST, 0] }],
  ])('goes just where one without them does: %s', async (_name, level, { end, ...walk }) => {
    const alone = await path(level, { ...walk, shapes: [] })

    expect(await path(level, { ...walk, shapes: EXTRAS })).toEqual(alone)
    expect(alone.at(-1)).toEqual([...end.map((value) => expect.closeTo(value, 1) as number), true])
  })

  it('stops another walker with them', async () => {
    const other: SceneEntityJson = { ...walker([0, REST, 0], { shapes: [{ size: [2, 1, 0.5], offset: [-2, 0, 0] }] }), name: 'Guard' }
    const fixture = await physicsFixture([FLOOR, other, walker([-2, REST, -3])])
    bodyOf(fixture).desiredVelocity = { x: 0, z: 3 }

    fixture.step(120)

    // The arm's near face is at z = -0.25.
    expectOutOf(-0.25, entityOf(fixture).position.z)
  })

  it('pushes a crate just as one without them does', async () => {
    const crate: SceneEntityJson = { name: 'Crate', position: [2, 0.5, 0], components: [{ type: 'Collider' }, { type: 'RigidBody', props: { mass: 5 } }] }
    // Behind it, and so heavy a share of its volume that its own shape keeps little of its mass.
    const run = async (shapes: ExtraColliderShape[]): Promise<number[]> => {
      const fixture = await physicsFixture([FLOOR, crate, walker([0, REST, 0], { shapes }, { mass: 2 })])
      bodyOf(fixture).desiredVelocity = { x: 3, z: 0 }
      fixture.step(120)
      return defined(fixture.game.find('Crate')).position.toArray()
    }

    const pushed = await run([])

    expect(pushed[0]).toBeGreaterThan(3)
    expect(await run([{ size: [2, 1.5, 2], offset: [-1.5, 0.1, 0] }])).toEqual(pushed.map((value) => expect.closeTo(value, 4) as number))
  })
})

describe('a walker and an L of walls that is one entity', () => {
  // Its own shape fills x from 1 to 2; the extra one, z from 3 to 4 west of it.
  const CORNER = box('Corner', [0, 1.5, 0], { size: [1, 3, 8], offset: [1.5, 0, 0], shapes: [{ size: [6, 3, 1], offset: [-2, 0, 3.5] }] })

  it('is stopped by the extra shape', async () => {
    const fixture = await physicsFixture([FLOOR, CORNER, walker([-2, REST, 0])])
    bodyOf(fixture).desiredVelocity = { x: 0, z: 3 }

    fixture.step(90)

    expectOutOf(3, entityOf(fixture).position.z)
  })

  it.each<[string, Point, Point]>([
    ['its own shape', [0.65, REST, 0], [0.59, REST, 0]],
    ['the extra one', [-2, REST, 2.65], [-2, REST, 2.59]],
    ['both', [0.65, REST, 2.65], [0.59, REST, 2.59]],
  ])('gets out of %s and stands', async (_name, start, end) => {
    const fixture = await physicsFixture([FLOOR, CORNER, walker(start)])

    const out = settled(fixture)

    expect(out).toEqual(end.map((value) => expect.closeTo(value, 2) as number))
    expect(bodyOf(fixture).grounded).toBe(true)
  })
})
