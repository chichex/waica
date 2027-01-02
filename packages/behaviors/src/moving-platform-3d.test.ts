// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Collider, loadScene, RigidBody } from '@waica/engine'
import { scene3d, use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { MovingPlatform } from './moving-platform.js'
import { block, box, course, platform, position, state, walker, walkerBody } from './test-moving-platform-3d.js'

use3dTestEnvironment()

async function characterTrace() {
  const fixture = await course([walker(), platform({ path: [[0, -1, 0], [0, -1, 2]], speed: 6, pause: 0.1 })])
  const lift = position(fixture, 'Lift')
  const rider = position(fixture, 'Walker')
  const trace = []
  for (let step = 0; step < 85; step++) {
    fixture.step(1)
    expect(rider.y - lift.y, `relative height at step ${step + 1}`).toBeCloseTo(0.82, 3)
    expect(rider.z).toBeCloseTo(lift.z, 4)
    expect(walkerBody(fixture).grounded).toBe(true)
    trace.push([...lift.toArray(), ...rider.toArray()])
  }
  expect(trace[0]?.[1]).toBeCloseTo(-0.1)
  expect(trace[12]?.[1]).toBeCloseTo(-1)
  expect(trace[12]?.[2]).toBe(0)
  expect(trace[40]?.[2]).toBeCloseTo(2)
  expect(trace.at(-1)?.[1]).toBeCloseTo(0)
  return trace
}

it('carries a character from the first downward step, around corners and back, deterministically', async () => {
  expect(await characterTrace()).toEqual(await characterTrace())
})

it('carries a feet-origin capsule to the top pause of a four-unit lift', async () => {
  const player = walker([0, 2.22, 0])
  player.components = [
    { type: 'Collider', props: { shape: 'capsule', radius: 0.5, height: 2.3, offset: [0, 1.15, 0] } },
    { type: 'RigidBody', props: { type: 'kinematic' } },
  ]
  const fixture = await course([player, platform({ path: [[0, 4, 0]], speed: 4, pause: 1 }, [0, 2, 0])])
  fixture.step(62)
  expect(position(fixture, 'Lift').y).toBe(6)
  expect(position(fixture, 'Walker').y).toBeCloseTo(6.22, 3)
  expect(walkerBody(fixture).grounded).toBe(true)
})

it('allows walking and jumping, without adding the platform velocity to the character', async () => {
  const fixture = await course([platform({ path: [[4, 0, 0]], speed: 3 }), walker()])
  const rider = position(fixture, 'Walker')
  const lift = position(fixture, 'Lift')
  const body = walkerBody(fixture)
  body.desiredVelocity = { x: 0, z: 2 }
  fixture.step(12)
  expect(rider.x).toBeCloseTo(lift.x, 4)
  expect(rider.z).toBeCloseTo(0.4, 4)
  expect(body.linearVelocity.x).toBeCloseTo(0, 4)
  expect(body.jump(5)).toBe(true)
  const x = rider.x
  fixture.step(6)
  expect(rider.x).toBeCloseTo(x, 4)
  expect(rider.y).toBeGreaterThan(1.1)
})

it('a jump that clears a rising lift gains only the character’s own vertical velocity', async () => {
  const fixture = await course([platform({ path: [[0, 4, 0]], speed: 4 }), walker()])
  fixture.step(1)
  const body = walkerBody(fixture)
  const rider = position(fixture, 'Walker')
  const before = rider.y
  expect(body.jump(5)).toBe(true)
  fixture.step(1)
  expect(rider.y - before).toBeCloseTo((5 - 9.81 / 60) / 60, 3)
})

it('rejects a lift step when a ceiling cuts a jump short', async () => {
  const fixture = await course([
    platform({ path: [[0, 4, 0]], speed: 12 }), walker(), block('Ceiling', [0, 1.85, 0], [4, 0.2, 4]),
  ])
  fixture.step(1)
  const body = walkerBody(fixture)
  const rider = position(fixture, 'Walker')
  const before = rider.y
  expect(body.jump(20)).toBe(true)
  fixture.step(1)
  expect(position(fixture, 'Lift').y).toBeCloseTo(0.2)
  expect(rider.y).toBeGreaterThan(before)
  expect(rider.y + 0.6).toBeLessThan(1.75)
  expect(state(fixture)).toMatchObject({ offset: { y: 0.2 } })
})

it('stays still and carries nobody while its Collider is off, then goes on from there (issue #573)', async () => {
  const fixture = await course([platform({ path: [[4, 0, 0]], speed: 3 }), walker()])
  const rider = position(fixture, 'Walker')
  const lift = position(fixture, 'Lift')
  const collider = defined(defined(fixture.game.find('Lift')).get(Collider))
  fixture.step(20)
  expect(lift.x).toBeCloseTo(1, 4)
  expect(rider.x).toBeCloseTo(1, 4)

  collider.enabled = false
  fixture.step(20)

  expect(lift.x).toBeCloseTo(1, 4)
  expect(rider.x).toBeCloseTo(1, 4)
  expect(rider.y).toBeLessThan(0.5)

  collider.enabled = true
  fixture.step(10)

  expect(lift.x).toBeCloseTo(1.5, 4)
})

it('stops carrying once the character walks off', async () => {
  const fixture = await course([platform({ path: [[4, 0, 0]], speed: 3 }), walker()])
  const rider = position(fixture, 'Walker')
  walkerBody(fixture).desiredVelocity = { x: 0, z: 4 }
  fixture.step(24)
  const x = rider.x
  fixture.step(5)
  expect(rider.x).toBeCloseTo(x, 5)
  expect(rider.y).toBeLessThan(0.82)
})

it('blocks a character walking into the side of a waiting platform', async () => {
  const fixture = await course([
    platform({ path: [[0, 0, 0]], pause: 1 }), walker([-1.8, 0, 0]),
    block('Floor', [0, -1.12, 0], [5, 1, 5]),
  ])
  walkerBody(fixture).desiredVelocity = { x: 3, z: 0 }
  fixture.step(30)
  expect(position(fixture, 'Walker').x).toBeCloseTo(-1.31, 2)
})

it('lands a falling character on a waiting platform', async () => {
  const fixture = await course([platform({ path: [[0, 0, 0]], pause: 1 }), walker([0, 2, 0])])
  fixture.step(45)
  expect(position(fixture, 'Walker').y).toBeCloseTo(0.82, 3)
  expect(walkerBody(fixture).grounded).toBe(true)
})

it('slides underneath a passenger held sideways by a wall', async () => {
  const fixture = await course([platform({ path: [[2, 0, 0]], speed: 12 }), walker(), block('Wall', [0.55, 1.3, 0], [0.2, 2, 4])])
  fixture.step(3)
  expect(position(fixture, 'Lift').x).toBeCloseTo(0.6)
  expect(position(fixture, 'Walker').x).toBeCloseTo(0.14, 2)
})

it('carries a rider up a diagonal lift even when a wall stops the sideways carry', async () => {
  const fixture = await course([
    platform({ path: [[2, 2, 0]], speed: 12 }), walker(), block('Wall', [0.55, 2, 0], [0.2, 2.4, 4]),
  ])
  fixture.step(3)
  const lift = position(fixture, 'Lift')
  const rider = position(fixture, 'Walker')
  expect(lift.x).toBeCloseTo(0.6 / Math.SQRT2, 4)
  expect(rider.x).toBeCloseTo(0.14, 2)
  expect(rider.y - lift.y).toBeCloseTo(0.82, 3)
  expect(walkerBody(fixture).grounded).toBe(true)
})

it('pushes a grounded character sideways while travelling down on a diagonal', async () => {
  const fixture = await course([
    platform({ path: [[1, -1, 0]], speed: 12 }, [-1.48, 0.7, 0]), walker([0, 0.62, 0]),
    block('Floor', [0, -0.5, 0], [4, 1, 4]),
  ])
  const lift = position(fixture, 'Lift')
  const rider = position(fixture, 'Walker')
  fixture.step(1)
  expect(rider.x).toBeCloseTo(0, 4)
  expect(rider.y).toBeCloseTo(0.62, 2)
  fixture.step(2)
  expect(lift.x).toBeCloseTo(-1.48 + 0.6 / Math.SQRT2, 4)
  expect(lift.y).toBeCloseTo(0.7 - 0.6 / Math.SQRT2, 4)
  expect(rider.x - lift.x).toBeCloseTo(1.3, 3)
  expect(rider.y).toBeGreaterThanOrEqual(0.6)
})

it('reports the placed origin even when the first step is blocked', async () => {
  const fixture = await course([
    platform({ path: [[0, 1, 0]], speed: 12 }, [4, 2, 3]),
    walker([4, 2.82, 3]), block('Stop', [4, 3.6, 3], [4, 0.2, 4]),
  ])
  const expected = { originX: 4, originY: 2, originZ: 3, offset: { x: 0, y: 0, z: 0 } }
  expect(state(fixture)).toMatchObject(expected)
  fixture.step(3)
  expect(state(fixture)).toMatchObject(expected)
  expect(position(fixture, 'Lift').y).toBe(2)
})

it.each([
  { label: 'ceiling', speed: 12, path: [[0, 1, 0]], rider: [0, 0.82, 0], wall: block('Stop', [0, 1.6, 0], [4, 0.2, 4]), axis: 'y', sign: 1 },
  // The lift moves less than the character's 0.02-unit resting gap in a step.
  { label: 'low ceiling at slow speed', speed: 0.6, path: [[0, 1, 0]], rider: [0, 0.82, 0], wall: block('Stop', [0, 1.525, 0], [4, 0.2, 4]), axis: 'y', sign: 1 },
  { label: 'wall', speed: 12, path: [[1, 0, 0]], rider: [1.35, 0, 0], wall: block('Stop', [1.8, 0, 0], [0.2, 4, 4]), axis: 'x', sign: 1 },
  { label: 'floor', speed: 12, path: [[0, -1, 0]], rider: [0, -0.85, 0], wall: block('Stop', [0, -1.6, 0], [4, 0.2, 4]), axis: 'y', sign: -1 },
] as const)('rejects the entire step when it would squeeze a character against a $label', async ({ speed, path, rider, wall, axis, sign }) => {
  const fixture = await course([platform({ path, speed }), walker([...rider]), wall])
  const lift = position(fixture, 'Lift')
  const passenger = position(fixture, 'Walker')
  fixture.step(3)
  expect(lift[axis]).toBe(0)
  expect(state(fixture)).toMatchObject({ offset: { x: 0, y: 0, z: 0 }, target: 1, forward: true, waiting: 0 })
  if (axis === 'y' && sign === 1) expect(passenger.y).toBeCloseTo(rider[1], 4)
  defined(fixture.game.find('Stop')).destroy()
  fixture.step(1)
  expect(lift[axis]).toBeCloseTo(sign * speed / 60, 4)
  expect(sign * (passenger[axis] - rider[axis === 'x' ? 0 : 1])).toBeGreaterThan(0.4 * speed / 60)
})

async function boxTrace() {
  const fixture = await course([
    platform({ path: [[1, 0, 0], [1, -1, 0]], speed: 6, pause: 0.1 }),
    box('Riding box', [0, 0.5, 0]), box('Pushed box', [1.45, 0, 0]),
  ])
  const trace = []
  for (let step = 0; step < 26; step++) {
    fixture.step(1)
    const lift = position(fixture, 'Lift')
    const rider = position(fixture, 'Riding box')
    expect(rider.x - lift.x).toBeCloseTo(0, 3)
    expect(rider.y - lift.y).toBeCloseTo(0.5, 2)
    trace.push([...lift.toArray(), ...rider.toArray(), position(fixture, 'Pushed box').x])
  }
  expect(trace[3]?.[6]).toBeGreaterThan(1.55)
  expect(trace[15]?.[1]).toBe(0)
  expect(trace.find((entry) => (entry[1] ?? 0) < -0.05)?.[1]).toBeCloseTo(-0.1)
  return trace
}

it('carries a frictionless box sideways and down immediately after a pause, and pushes a box ahead', async () => {
  expect(await boxTrace()).toEqual(await boxTrace())
})

it('carries a frictionless box with linear damping without losing distance or introducing slide', async () => {
  const fixture = await course([platform({ path: [[4, 0, 0]] }), box('Box', [0, 0.5, 0], 8)])
  const body = defined(defined(fixture.game.find('Box')).get(RigidBody))
  fixture.step(1)
  expect(position(fixture, 'Box').x).toBeCloseTo(position(fixture, 'Lift').x, 4)
  fixture.step(59)
  expect(position(fixture, 'Box').x).toBeCloseTo(position(fixture, 'Lift').x, 4)
  expect(body.linearVelocity.x).toBeCloseTo(0, 4)
})

it('does not push a dynamic box into its wall', async () => {
  const fixture = await course([
    platform({ path: [[1, 0, 0]], speed: 12 }), box('Box', [1.4, 0, 0]),
    block('Wall', [1.85, 0, 0], [0.2, 2, 4]),
  ])
  fixture.step(1)
  expect(position(fixture, 'Lift').x).toBe(0)
  expect(position(fixture, 'Box').x).toBeCloseTo(1.4)
  defined(fixture.game.find('Wall')).destroy()
  fixture.step(1)
  expect(position(fixture, 'Lift').x).toBeCloseTo(0.2)
  expect(position(fixture, 'Box').x).toBeCloseTo(1.5, 2)
})

it('rejects both legs of a step when the second would squeeze a rider, rolling back the cursor and every pose', async () => {
  const fixture = await course([
    platform({ path: [[0.1, 0, 0], [0.1, 0.1, 0]], speed: 12, loop: true }), walker(),
    block('Stop', [0, 1.56, 0], [4, 0.2, 4]), box('Box', [0, 0.5, 0.6]), box('Ahead', [1.33, 0, 0]),
  ])
  fixture.step(1)
  expect(position(fixture, 'Lift').toArray()).toEqual([0, 0, 0])
  expect(position(fixture, 'Walker').x).toBe(0)
  expect(position(fixture, 'Box').x).toBe(0)
  expect(position(fixture, 'Ahead').x).toBeCloseTo(1.33, 5)
  expect(state(fixture)).toMatchObject({ offset: { x: 0, y: 0, z: 0 }, target: 1, forward: true, waiting: 0 })
  defined(fixture.game.find('Stop')).destroy()
  fixture.step(1)
  expect(position(fixture, 'Lift').x).toBeCloseTo(0.1)
  expect(position(fixture, 'Lift').y).toBeCloseTo(0.1)
  fixture.step(1)
  // A loop returns directly to the origin before beginning the first leg again.
  expect(position(fixture, 'Lift').y).toBeCloseTo(0)
})

it('loads a prefab child with the XYZ default and keeps its visible and physics poses together', async () => {
  const fixture = await course([])
  const child = platform({ offset: null, target: 99, advance: null, inspectState: null })
  loadScene(fixture.game, scene3d([{ name: 'Parent', position: [10, 2, 0], prefab: 'tiles/holder' }, box('Falling', [0, 5, 0])]), {
    ...fixture.registry,
    prefabs: { 'tiles/holder': { waicaPrefab: 1, type: 'tile', components: [], children: [child] } },
  })
  fixture.step(60)
  const lift = defined(fixture.game.find('Lift'))
  const body = defined(fixture.game.physics.recordOf(lift)).body
  expect(lift.position.x).toBeCloseTo(12)
  expect(lift.position.x).toBe(body.translation().x)
  expect(state(fixture)).toMatchObject({ path: [[4, 0, 0]], offset: { y: 0, z: 0 } })
  expect(position(fixture, 'Falling').y).toBeLessThan(4)
})

it('reports zero remaining wait after a sub-step pause elapses', async () => {
  const fixture = await course([platform({ path: [[0.25, 0, 0]], speed: 6, pause: 0.01 })])
  fixture.step(3)
  expect(state(fixture)).toMatchObject({ waiting: 0.01 })
  fixture.step(1)
  expect(state(fixture)).toMatchObject({ waiting: 0, offset: { x: 0.25 } })
  fixture.step(1)
  expect(state(fixture)).toMatchObject({ waiting: 0 })
  expect(position(fixture, 'Lift').x).toBeCloseTo(0.15)
})

it.each([true, false])('restores a fixed collider after removing a platform (cleanup hook: %s)', async (cleanup) => {
  const fixture = await course([platform({ path: [[4, 0, 0]] }), walker()])
  const lift = defined(fixture.game.find('Lift'))
  const motion = defined(lift.get(MovingPlatform))
  fixture.step(3)
  const x = lift.position.x
  if (cleanup) motion.onDestroy()
  lift.components.splice(lift.components.indexOf(motion), 1)
  fixture.step(3)
  expect(fixture.game.physics.recordOf(lift)?.kind).toBe('fixed')
  expect(lift.position.x).toBe(x)
  expect(position(fixture, 'Walker').x).toBeCloseTo(x, 4)
  expect(walkerBody(fixture).grounded).toBe(true)
})

it.each([{ path: [[4, 0]] }, { speed: 50 }, { pause: -1 }, { loop: 'false' }])('leaves an invalid platform still (%j) without stopping the simulation', async (props) => {
  const fixture = await course([platform(props), box('Box', [0, 5, 0])])
  fixture.step(10)
  expect(position(fixture, 'Lift').x).toBe(0)
  expect(position(fixture, 'Box').y).toBeLessThan(5)
})
