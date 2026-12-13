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

// Issue #336: a kinematic capsule walked diagonally over one large box sank
// into it (its centre from 0.43 to 0.08 in 300 steps, where it rests at 0.91),
// and one standing still dropped 0.45 into it for a few steps. Rapier's own
// snap to the ground and its depenetration of a body that asks for no move
// misread a large box.

use3dTestEnvironment()

/** How far above its ground a kinematic body rests: twice the controller's skin of 0.01. */
const REST_GAP = 0.02
/** A kinematic capsule of radius 0.4 and height 1.8 (its centre 0.9 above its bottom), its bottom at `bottom`. */
function walker(bottom = 0, extra: Record<string, unknown> = {}): SceneEntityJson {
  return {
    name: 'Walker',
    position: [0, bottom + 0.9, 0],
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
      { type: 'RigidBody', props: { type: 'kinematic', ...extra } },
    ],
  }
}

/** Where the walker's centre rests on a floor whose top is at `top`. */
const restingOn = (top: number): number => top + 0.9 + REST_GAP

const bodyOf = (fixture: PhysicsFixture): RigidBody => defined(fixture.game.find('Walker')?.get(RigidBody))
const heightOf = (fixture: PhysicsFixture): number => defined(fixture.game.find('Walker')).position.y

interface Trace {
  /** The lowest and highest the walker's centre was at any step. */
  lowest: number
  highest: number
  /** The steps it was not grounded on. */
  airborne: number
}

/** Takes `steps` steps, setting the desired velocity `velocityAt(step)` before each, and traces the height. */
function walk(fixture: PhysicsFixture, steps: number, velocityAt: (step: number) => { x: number; z: number }): Trace {
  const trace: Trace = { lowest: Infinity, highest: -Infinity, airborne: 0 }
  for (let step = 0; step < steps; step += 1) {
    bodyOf(fixture).desiredVelocity = velocityAt(step)
    fixture.step(1)
    trace.lowest = Math.min(trace.lowest, heightOf(fixture))
    trace.highest = Math.max(trace.highest, heightOf(fixture))
    if (!bodyOf(fixture).grounded) trace.airborne += 1
  }
  return trace
}

/** The Knight's walk of 6 units per second along a diagonal: 6 / √2 on each axis. */
const WALK = 6 / Math.SQRT2

describe('a kinematic capsule walking over one large box stays on it (issue #336)', () => {
  it('walks { x: 1, z: 1 } for 300 steps at its resting height, grounded at every step: the walk the issue reported', async () => {
    const fixture = await physicsFixture([FLOOR, walker()])
    fixture.step(10)

    const trace = walk(fixture, 300, () => ({ x: 1, z: 1 }))

    expect(trace.lowest).toBeCloseTo(restingOn(0), 2)
    expect(trace.highest).toBeCloseTo(restingOn(0), 2)
    expect(trace.airborne).toBe(0)
    const { x, z } = defined(fixture.game.find('Walker')).position
    expect([x, z]).toEqual([expect.closeTo(5, 1), expect.closeTo(5, 1)])
  })

  it.each([
    [1, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
  ])('walks the (%d, %d) diagonal at 6 units per second, back and forth for 400 steps, at its resting height', async (dx, dz) => {
    const fixture = await physicsFixture([FLOOR, walker()])
    fixture.step(10)

    // 100 steps each way keeps it on the 40-unit floor: about 7 units on each axis.
    const trace = walk(fixture, 400, (step) => {
      const way = Math.floor(step / 100) % 2 === 0 ? 1 : -1
      return { x: dx * way * WALK, z: dz * way * WALK }
    })

    expect(trace.lowest).toBeCloseTo(restingOn(0), 2)
    expect(trace.highest).toBeCloseTo(restingOn(0), 2)
    expect(trace.airborne).toBe(0)
  })

  it('stands still for 120 steps at its resting height at every step, not only once it settles', async () => {
    const fixture = await physicsFixture([FLOOR, walker()])
    fixture.step(1)

    const trace = walk(fixture, 120, () => ({ x: 0, z: 0 }))

    expect(trace.lowest).toBeCloseTo(restingOn(0), 2)
    expect(trace.highest).toBeCloseTo(restingOn(0), 2)
    expect(trace.airborne).toBe(0)
  })
})

/** A static box `height` tall, its top at y = height, covering x from -4 to 1 (the walker starts over it). */
function ledge(height: number): SceneEntityJson {
  return { name: 'Ledge', position: [-1.5, height / 2, 0], components: [{ type: 'Collider', props: { size: [5, height, 6] } }] }
}

describe('the ground under a kinematic capsule (issue #336)', () => {
  it('walks off a 0.15 ledge hugging its edge down to the floor: grounded at all but its steepest step', async () => {
    const fixture = await physicsFixture([FLOOR, ledge(0.15), walker(0.15)])
    fixture.step(10)
    expect(heightOf(fixture)).toBeCloseTo(restingOn(0.15), 2)

    const trace = walk(fixture, 60, () => ({ x: 3, z: 0 }))

    expect(trace.airborne).toBeLessThanOrEqual(1)
    expect(heightOf(fixture)).toBeCloseTo(restingOn(0), 2)
  })

  it('falls off the same ledge with a snapDistance of 0', async () => {
    const fixture = await physicsFixture([FLOOR, ledge(0.15), walker(0.15, { snapDistance: 0 })])
    fixture.step(10)

    const trace = walk(fixture, 60, () => ({ x: 3, z: 0 }))

    expect(trace.airborne).toBeGreaterThan(5)
    expect(heightOf(fixture)).toBeCloseTo(restingOn(0), 2)
    expect(bodyOf(fixture).grounded).toBe(true)
  })

  it('rises onto a floor it starts 0.05 inside, standing still', async () => {
    const fixture = await physicsFixture([FLOOR, walker(-0.05)])

    fixture.step(10)

    expect(heightOf(fixture)).toBeCloseTo(restingOn(0), 2)
    expect(bodyOf(fixture).grounded).toBe(true)
  })

  it('stands and walks under a ceiling 0.08 above its head, grounded at every step', async () => {
    // The ceiling's underside is at 1.9; the walker's top rests at 1.82.
    const ceiling: SceneEntityJson = { name: 'Ceiling', position: [0, 2.4, 0], components: [{ type: 'Collider', props: { size: [12, 1, 12] } }] }
    const fixture = await physicsFixture([FLOOR, ceiling, walker()])
    fixture.step(10)

    const trace = walk(fixture, 120, (step) => (step < 60 ? { x: 0, z: 0 } : { x: 3, z: 3 }))

    expect(trace.lowest).toBeCloseTo(restingOn(0), 2)
    expect(trace.highest).toBeCloseTo(restingOn(0), 2)
    expect(trace.airborne).toBe(0)
  })
})
