// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { RigidBody } from '../components/rigid-body.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { crate, FLOOR, physicsFixture, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'

// Issue #207: a kinematic body moved by a displacement on top of its desired
// velocity, through the character controller (what root motion moves it by).

use3dTestEnvironment()

/** A kinematic capsule of radius 0.4 and height 1.8 standing on the floor at x (its centre 0.9 above y = 0). */
function walker(x = 0): SceneEntityJson {
  return {
    name: 'Walker',
    position: [x, 0.9, 0],
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
    ],
  }
}

/** A static wall 1 thick on x, its near face at x = 3. */
const WALL: SceneEntityJson = { name: 'Wall', position: [3.5, 1, 0], components: [{ type: 'Collider', props: { size: [1, 2, 6] } }] }

const bodyOf = (fixture: PhysicsFixture, name = 'Walker'): RigidBody => defined(fixture.game.find(name)?.get(RigidBody))
const xOf = (fixture: PhysicsFixture, name = 'Walker'): number => defined(fixture.game.find(name)).position.x

/** Settles the walker on the floor, then displaces it by `dx` on x before each of `steps` steps. */
function displaceEachStep(fixture: PhysicsFixture, dx: number, steps: number): void {
  fixture.step(5)
  for (let frame = 0; frame < steps; frame += 1) {
    bodyOf(fixture).displace({ x: dx, z: 0 })
    fixture.step(1)
  }
}

describe('RigidBody.displace moves a kinematic body through the character controller (issue #207)', () => {
  it('moves it by the displacement on its next step, staying on the ground', async () => {
    const fixture = await physicsFixture([FLOOR, walker()])

    displaceEachStep(fixture, 0.05, 30)

    expect(xOf(fixture)).toBeCloseTo(1.5, 3)
    expect(bodyOf(fixture).grounded).toBe(true)
  })

  it('uses a displacement once: a step that asked for none stays put', async () => {
    const fixture = await physicsFixture([FLOOR, walker()])
    displaceEachStep(fixture, 0.3, 1)

    fixture.step(10)

    expect(xOf(fixture)).toBeCloseTo(0.3, 3)
  })

  it('adds two displacements asked for in one step', async () => {
    const fixture = await physicsFixture([FLOOR, walker()])
    fixture.step(5)
    bodyOf(fixture).displace({ x: 0.1, z: 0.2 })
    bodyOf(fixture).displace({ x: 0.1, z: -0.1 })
    fixture.step(1)

    const { x, z } = defined(fixture.game.find('Walker')).position
    expect([x, z]).toEqual([expect.closeTo(0.2, 3), expect.closeTo(0.1, 3)])
  })

})

describe('RigidBody.displace beside the rest of the move (issue #207)', () => {
  it('adds to the desired velocity: 6 u/s plus 0.05 a step covers 9 in one second', async () => {
    const fixture = await physicsFixture([FLOOR, walker()])
    fixture.step(5)
    bodyOf(fixture).desiredVelocity = { x: 6, z: 0 }
    const start = xOf(fixture)

    for (let frame = 0; frame < 60; frame += 1) {
      bodyOf(fixture).displace({ x: 0.05, z: 0 })
      fixture.step(1)
    }

    expect(xOf(fixture) - start).toBeCloseTo(9, 2)
  })

  it('stops at a wall like a walk does', async () => {
    const fixture = await physicsFixture([FLOOR, walker(), WALL])

    displaceEachStep(fixture, 0.1, 60)

    // The capsule's radius and the controller's skin keep its centre short of the wall's face at x = 3.
    expect(xOf(fixture)).toBeLessThan(3 - 0.4 + 0.02)
    expect(xOf(fixture)).toBeGreaterThan(3 - 0.4 - 0.05)
  })

  it('ignores a displacement that is not two finite numbers', async () => {
    const fixture = await physicsFixture([FLOOR, walker()])

    fixture.step(5)
    bodyOf(fixture).displace({ x: Number.NaN, z: 0 })
    bodyOf(fixture).displace({ x: 0, z: Number.POSITIVE_INFINITY })
    fixture.step(5)

    const { x, z } = defined(fixture.game.find('Walker')).position
    expect([x, z]).toEqual([0, 0])
  })

  it('does nothing to a dynamic body', async () => {
    const fixture = await physicsFixture([FLOOR, crate('Crate', 0.5)])
    fixture.step(30)
    const before = xOf(fixture, 'Crate')

    bodyOf(fixture, 'Crate').displace({ x: 1, z: 0 })
    fixture.step(1)

    expect(xOf(fixture, 'Crate')).toBeCloseTo(before, 6)
  })
})
