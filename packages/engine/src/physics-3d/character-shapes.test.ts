// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { ColliderShape } from '../components/collider.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR } from '../test-physics-3d.js'
import { bodyOf, entityOf, expectOutOf, REST, settled, trace, walker, type Point } from './test-character-overlap.js'
import { boxMesh, modelled, modelledFixture, ShapedModels, solidOf, type ModelledFixture } from './test-model-collider.js'

// Issue #466: a kinematic body on, against and inside the shapes that are not
// a box, a sphere or a capsule.

use3dTestEnvironment()

const SHAPES: ColliderShape[] = ['cylinder', 'mesh', 'hull']

/** A block standing on the floor, its west side at x = 2. */
const block = (shape: ColliderShape, height: number) => solidOf(shape, { name: 'Block', position: [3, height / 2, 0], size: [2, height, 2] })

describe.each(SHAPES)('a walker and a %s', (shape) => {
  it('stands on it', async () => {
    const fixture = await modelledFixture([FLOOR, solidOf(shape, { name: 'Block', position: [0, 0.5, 0], size: [4, 1, 4] }), walker([0, 1 + REST, 0])])

    const [x, y, z] = settled(fixture)

    expect([x, y, z]).toEqual([0, expect.closeTo(1 + REST, 3), 0])
    expect(bodyOf(fixture).grounded).toBe(true)
  })

  it('climbs it when it is a step, and is stopped by it when it is taller', async () => {
    const low = await modelledFixture([FLOOR, block(shape, 0.3), walker([0, REST, 0])])
    bodyOf(low).desiredVelocity = { x: 6, z: 0 }
    low.step(30)
    expect(entityOf(low).position.x).toBeGreaterThan(2.2)
    expect(entityOf(low).position.y).toBeCloseTo(0.3 + REST, 2)

    const high = await modelledFixture([FLOOR, block(shape, 1), walker([0, REST, 0])])
    bodyOf(high).desiredVelocity = { x: 6, z: 0 }
    high.step(60)
    expect(entityOf(high).position.x).toBeLessThan(2 - 0.4 + 0.001)
    expect(entityOf(high).position.x).toBeGreaterThan(2 - 0.4 - 0.05)
    expect(entityOf(high).position.y).toBeCloseTo(REST, 2)
  })

  it('gets out of its side', async () => {
    const fixture = await modelledFixture([FLOOR, block(shape, 3), walker([1.65, REST, 0])])

    const [x, y, z] = settled(fixture)

    expectOutOf(2, x)
    expect([y, z]).toEqual([expect.closeTo(REST, 3), expect.closeTo(0, 3)])
  })
})

/** A level of one file: a floor whose top is y = 0 and whatever else stands on it. */
function level(...others: ReturnType<typeof boxMesh>[]) {
  const models = new ShapedModels({ '/level.glb': () => [boxMesh([40, 1, 40], [0, -0.5, 0]), ...others] })
  return (start: Point, rigid = {}): Promise<ModelledFixture> => modelledFixture([modelled('Level', '/level.glb', { shape: 'mesh' }), walker(start, {}, rigid)], { models })
}

describe('a walker on a floor of many triangles', () => {
  it.each([
    ['tiles side by side', () => Array.from({ length: 144 }, (_, index) => boxMesh([1, 1, 1], [(index % 12) - 2, -0.5, Math.floor(index / 12) - 2]))],
    ['one plane with no thickness', () => [new THREE.Mesh(new THREE.PlaneGeometry(24, 24, 24, 24).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial())]],
    ['a box with no height', () => [boxMesh([24, 0, 24])]],
  ])('%s: crosses it at its resting height, on the ground at every step', async (_name, meshes) => {
    const models = new ShapedModels({ '/floor.glb': meshes })
    const fixture = await modelledFixture([modelled('Floor', '/floor.glb', { shape: 'mesh' }), walker([-1.7, REST, -1.6])], { models })
    bodyOf(fixture).desiredVelocity = { x: 2, z: 1.7 }

    for (let step = 0; step < 240; step += 1) {
      fixture.step(1)
      expect(entityOf(fixture).position.y).toBeCloseTo(REST, 2)
      expect(bodyOf(fixture).grounded).toBe(true)
    }

    expect(entityOf(fixture).position.x).toBeCloseTo(-1.7 + 8, 1)
    expect(entityOf(fixture).position.z).toBeCloseTo(-1.6 + 6.8, 1)
  })
})

describe('a walker on the slopes of a mesh', () => {
  it('climbs a slope of 30 degrees and stands on it', async () => {
    const fixture = await level(boxMesh([8, 1, 8], [2, 1.5, 0], 30))([-1, REST, 0])
    fixture.step(20)
    bodyOf(fixture).desiredVelocity = { x: 3, z: 0 }

    fixture.step(60)

    expect(entityOf(fixture).position.y).toBeGreaterThan(1.5)
    expect(bodyOf(fixture).grounded).toBe(true)
  })

  it('does not climb one of 70 degrees, steeper than its maxSlope', async () => {
    const fixture = await level(boxMesh([8, 1, 8], [2, 1.5, 0], 70))([-1, REST, 0], { maxSlope: 45 })
    bodyOf(fixture).desiredVelocity = { x: 3, z: 0 }

    fixture.step(120)

    expect(entityOf(fixture).position.y).toBeLessThan(REST + 0.3)
  })
})

describe('a walker in a level of a single mesh, floor and walls', () => {
  // The wall's west face is at x = 1.
  const walled = level(boxMesh([1, 3, 8], [1.5, 1.5, 0]))

  it('walks at its resting height until the wall stops it', async () => {
    const fixture = await walled([-3, REST, 0])
    bodyOf(fixture).desiredVelocity = { x: 3, z: 0 }

    for (const [, y] of trace(fixture, 120)) expect(y).toBeCloseTo(REST, 2)

    expect(entityOf(fixture).position.x).toBeLessThan(0.6 + 0.001)
    expect(entityOf(fixture).position.x).toBeGreaterThan(0.6 - 0.05)
    expect(bodyOf(fixture).grounded).toBe(true)
  })

  // The last two touch the floor as the way out is looked for: a cast along it would take the floor for the wall.
  it.each([
    ['at its resting height', { height: REST, tall: 3, rigid: {} }],
    ['a little sunk into the floor', { height: 0.8, tall: 3, rigid: {} }],
    ['with its feet on the floor, by a wall of its chest’s height', { height: 0.8999, tall: 1.2, rigid: {} }],
    ['with its feet on the floor and no gravity', { height: 0.9, tall: 3, rigid: { gravityScale: 0 } }],
  ])('gets out of the wall it starts in, %s, and stands on the floor without sinking', async (_name, { height, tall, rigid }) => {
    const fixture = await level(boxMesh([1, tall, 8], [1.5, tall / 2, 0]))([0.65, height, 0], rigid)

    for (const [, y] of trace(fixture, 5)) expect(y).toBeGreaterThan(Math.min(height, REST) - 0.001)
    const [x, y, z] = settled(fixture)

    expectOutOf(1, x)
    expect([y, z]).toEqual([expect.closeTo(REST, 3), expect.closeTo(0, 3)])
    expect(bodyOf(fixture).grounded).toBe(true)
  })

  it('comes up out of a floor it starts sunk in, with its centre still above', async () => {
    const fixture = await walled([-3, 0.4, 0])

    const [x, y, z] = settled(fixture)

    expect([x, y, z]).toEqual([-3, expect.closeTo(REST, 3), 0])
  })
})

/** A slope up to the west from the foot of a wall whose face is at x = 1, and how high the walker rests on it at x = 0.65. */
function slope(degrees: number) {
  const lean = (degrees * Math.PI) / 180
  const height = 0.35 * Math.tan(lean) + 0.5 + 0.4 / Math.cos(lean) + 0.02
  return { height, beside: boxMesh([40, 1, 40], [1 - 0.5 * Math.sin(lean), -0.5 * Math.cos(lean), 0], -degrees) }
}

describe('a walker in a wall of a single mesh with more than a level floor on its way out', () => {
  // Each is within the walker's width of where it gets out to.
  it.each([
    ['a slope of 5 degrees', slope(5)],
    ['a slope of 20 degrees', slope(20)],
    ['a step', { height: REST, beside: boxMesh([5, 0.2, 8], [-2.5, 0.1, 0]) }],
    ['a curb', { height: REST, beside: boxMesh([0.15, 0.1, 8], [0.1, 0.05, 0]) }],
    ['another wall', { height: REST, beside: boxMesh([1, 3, 8], [-0.8, 1.5, 0]) }],
  ])('gets out beside %s, no farther than it needs, and stands', async (_name, { height, beside }) => {
    const fixture = await level(boxMesh([1, 6, 8], [1.5, 1, 0]), beside)([0.65, height, 0])

    const [x, y] = trace(fixture, 60)[59] ?? [0, 0]

    expectOutOf(1, x)
    expect(y).toBeGreaterThan(height - 0.001)
    // The way out rises 0.022 on the steeper slope.
    expect(y).toBeLessThan(height + 0.03)
    expect(bodyOf(fixture).grounded).toBe(true)
  })
})
