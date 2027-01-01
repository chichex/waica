// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, RigidBody, SIMULATION_STEP } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { Patrol } from './patrol.js'
import { box, Driver, prey, scheduledArena, walker } from './test-route-3d.js'

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The player', states: {} } } }))

async function corridor(wallZ: number, kind = 'player', moverType: 'Patrol' | 'Chaser' = 'Patrol') {
  const blocker = kind === 'player' ? defined(prey([0, 0]).components?.[0]) : { type: 'Patrol', props: { avoidMovers: true } }
  const range = moverType === 'Patrol' ? { distance: 5 } : { range: 5 }
  const fixture = await scheduledArena([
    walker('Sentry', [0, 0], blocker),
    walker('Walker', [-2.5, 0], { type: moverType, props: { ...range, speed: 3, avoidMovers: true } }),
    box('North', [0, -wallZ], [12, 2, 1]), box('South', [0, wallZ], [12, 2, 1]),
  ])
  const mover = defined(fixture.game.find('Walker'))
  const other = defined(fixture.game.find('Sentry'))
  defined(other.get(Driver)).active = false
  return { fixture, mover, other }
}

it.each(['player', 'Patrol'])('passes a stationary %s at the centre of a wide corridor and reaches the rail end', async (kind) => {
  const { fixture, mover, other } = await corridor(1.9, kind)
  const patrol = defined(mover.get(Patrol))
  let crossed = false
  for (let step = 0; step < 180 && mover.position.x < 2.4; step += 1) {
    fixture.step(1)
    expect(patrol.getAnimationFacing()).toBe('e')
    // It walks by without stopping beside what it passes.
    expect(defined(mover.get(RigidBody)).desiredVelocity).not.toEqual({ x: 0, z: 0 })
    const { x, z } = mover.position
    crossed ||= Math.abs(x) < 0.1 && Math.abs(z) > 0.8
  }
  expect(mover.position.x).toBeGreaterThanOrEqual(2.4)
  expect(crossed).toBe(true)
  expect(other.position.x).toBeCloseTo(0)
  expect(other.position.z).toBeCloseTo(0)
})

it('waits about one second for a stationary player in a single-file corridor, then turns back', async () => {
  const { fixture, mover } = await corridor(1.175)
  const patrol = defined(mover.get(Patrol))
  const body = defined(mover.get(RigidBody))
  let waitSteps = 0
  for (let step = 0; step < 180 && patrol.getAnimationFacing() === 'e'; step += 1) {
    fixture.step(1)
    const { x, z } = body.desiredVelocity
    if (mover.position.x > -2.45 && x === 0 && z === 0) waitSteps += 1
  }
  expect(patrol.getAnimationFacing()).toBe('w')
  expect(waitSteps * SIMULATION_STEP).toBeGreaterThanOrEqual(0.9)
  expect(waitSteps * SIMULATION_STEP).toBeLessThanOrEqual(1.1)
  expect(mover.position.x).toBeLessThan(-0.75)
  fixture.step(15)
  expect(mover.position.x).toBeLessThan(-1.35)
})

it('a Chaser keeps asking to walk when its wait for the stationary player expires', async () => {
  const { fixture, mover, other } = await corridor(1.175, 'player', 'Chaser')
  const body = defined(mover.get(RigidBody))
  fixture.step(85)
  expect(body.desiredVelocity).toEqual({ x: 0, z: 0 })
  fixture.step(95)
  const { x, z } = other.position.clone().sub(mover.position)
  const scale = 3 / Math.hypot(x, z)
  expect(body.desiredVelocity.x).toBeCloseTo(x * scale)
  expect(body.desiredVelocity.z).toBeCloseTo(z * scale)
  expect(mover.position.x).toBeLessThan(-0.75)
})

it('passes a mover that asks to walk the same way at the same speed but that something holds', async () => {
  const { fixture, mover, other } = await corridor(1.9, 'Patrol')
  // The Sentry keeps asking to walk on, and every step leaves it where it was.
  const held = defined(other.get(RigidBody))
  const holding = other.position.x
  let waited = 0
  for (let step = 0; step < 180 && mover.position.x < 2.4; step += 1) {
    held.desiredVelocity = { x: 3, z: 0 }
    fixture.step(1)
    other.position.x = holding
    const { x, z } = defined(mover.get(RigidBody)).desiredVelocity
    if (x === 0 && z === 0) waited += 1
    expect(defined(mover.get(Patrol)).getAnimationFacing()).toBe('e')
  }
  expect(mover.position.x).toBeGreaterThanOrEqual(2.4)
  expect(waited).toBe(0)
})
