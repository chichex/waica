// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, RigidBody, SIMULATION_STEP, StateMachine } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { worldOf } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { knockBackFrom, knockbackVelocity } from './knockback-3d.js'
import { drive3d } from './mover-3d.js'
import { buildNavigationGrid3d, feetOf, navigationAgentOf } from './navigation-grid-3d.js'
import { PATROLLER_ROLE, PATROLLER_STATE_GRAPH } from './patrol.js'
import { planRoute3d, Route3d } from './route-3d.js'
import { Driver, prey, recordSearches } from './test-route-3d.js'
import { FAR, FLOOR, JUMP, mover, NEAR, pad, run, stage } from './test-route-maneuvers-3d.js'

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} }, patroller: PATROLLER_ROLE } }))
afterEach(() => vi.restoreAllMocks())

it.each(['drop', 'jump'] as const)('lets Patrol %s to a rail end on another floor', async (kind) => {
  const drop = kind === 'drop'
  const height = drop ? 0.8 : 0.65
  const raised = drop ? pad('Balcony', { x: -1, width: 2, top: height }) : pad('Crate', { x: 1.85, width: 2.7, top: height })
  const limits = drop ? { dropHeight: 0.81 } : { ...JUMP, jumpHeight: 1.1 }
  const fixture = await stage([FLOOR, raised, mover(-1.25, drop ? height : 0, { patrol: true, ...limits })])
  const endHeight = drop ? 0 : height
  expect(run(fixture, 175).some(({ x, feet, grounded }) => grounded && x > 2.1 && Math.abs(feet - endHeight) < 0.05)).toBe(true)
})

it.each([undefined, 0.56])('jumps across a descending gap (dropHeight %s)', async (dropHeight) => {
  const upper = pad('Upper', { x: -1.5, width: 3, top: 0.55 })
  const lower = pad('Lower', { x: 2.7, width: 3.2, top: 0 })
  const fixture = await stage([upper, lower, mover(-1.25, 0.55, { ...JUMP, dropHeight }), prey([2.25, 0.25], 0)])
  const jump = vi.spyOn(defined(fixture.game.find('Mover')?.get(RigidBody)), 'jump')
  const end = defined(run(fixture, 135).at(-1))
  expect(jump).toHaveBeenCalledTimes(1)
  expect(end.x).toBeGreaterThan(2)
  expect(end.feet).toBeCloseTo(0, 1)
})

it('uses an intermediate arc when a lip and ceiling exclude low and high jumps', async () => {
  const lip = pad('Lip', { x: 0.4, width: 0.22, top: 0.36, depth: 6 })
  const roof = pad('Roof', { x: 0.4, width: 2.6, top: 2.78, depth: 6 })
  const fixture = await stage([NEAR, FAR, lip, roof, mover(-1.25, 0, JUMP), prey([2.25, 0.25], 0)])
  const jump = vi.spyOn(defined(fixture.game.find('Mover')?.get(RigidBody)), 'jump')
  const seen = run(fixture, 125)
  expect(jump).toHaveBeenCalledTimes(1)
  expect(Math.max(...seen.map(({ feet }) => feet))).toBeGreaterThan(0.4)
  expect(Math.max(...seen.map(({ feet }) => feet))).toBeLessThan(0.7)
  expect(defined(seen.at(-1)).x).toBeGreaterThan(2)
})

it('lands a box-shaped mover on a ramp at the height of its uphill contact', async () => {
  const ramp = { ...pad('Ramp', { x: 2.4, width: 3.2, top: 0.45 }), rotation: [0, 0, 15] as [number, number, number] }
  const collider = { shape: 'box', size: [0.65, 1.8, 0.65] }
  const fixture = await stage([NEAR, ramp, mover(-1.25, 0, { ...JUMP, collider }), prey([2.25, 0.25], 0.43)])
  const jump = vi.spyOn(defined(fixture.game.find('Mover')?.get(RigidBody)), 'jump')
  const end = defined(run(fixture, 160).at(-1))
  expect(jump).toHaveBeenCalledTimes(1)
  expect(end.x).toBeGreaterThan(2)
  expect(end.grounded).toBe(true)
  expect(end.feet).toBeGreaterThan(0.44)
})

it.each([0, 0.75])('does not jump a gap that requires exceeding speed %s', async (speed) => {
  const fixture = await stage([NEAR, FAR, mover(-1.25, 0, { ...JUMP, speed }), prey([2.25, 0.25], 0)])
  const jump = vi.spyOn(defined(fixture.game.find('Mover')?.get(RigidBody)), 'jump')
  const end = defined(run(fixture, 110).at(-1))
  expect(jump).not.toHaveBeenCalled()
  if (!speed) expect(end.x).toBeCloseTo(-1.25, 5)
  else expect(end.x).toBeLessThan(0)
})

it('lets a custom mover use next through take-off and landing without changing its speed multiplier', async () => {
  const fixture = await stage([NEAR, FAR, mover(-1.25, 0)])
  const entity = defined(fixture.game.find('Mover'))
  const body = defined(entity.get(RigidBody))
  const jump = vi.spyOn(body, 'jump')
  const route = new Route3d()
  const goal = { x: 2.25, y: 0, z: 0.25 }
  const speed = 3
  defined(entity.get(Driver)).active = false
  for (let i = 0; i < 105; i += 1) {
    fixture.step(1)
    const way = route.next(entity, goal, { multiFloor: true, speed, ...JUMP }) ?? { x: 0, z: 0 }
    expect(Math.hypot(way.x, way.z)).toBeLessThanOrEqual(1 + 1e-9)
    drive3d(entity, { x: way.x * speed, z: way.z * speed }, SIMULATION_STEP)
  }
  expect(jump).toHaveBeenCalledTimes(1)
  expect(entity.position.x).toBeGreaterThan(2)
  expect(body.grounded).toBe(true)
})

it('keeps steering in an ordinary jump after the push ends, without searching in the air', async () => {
  const fixture = await stage([FLOOR, mover(-1.25, 0, JUMP), prey([3.25, 0.25], 0)])
  const entity = defined(fixture.game.find('Mover'))
  const body = defined(entity.get(RigidBody))
  const log = recordSearches()
  fixture.step(5)
  expect(body.jump(5)).toBe(true)
  const origin = fixture.game.spawn('Push source')
  origin.position.set(entity.position.x, entity.position.y, entity.position.z - 1)
  knockBackFrom(entity, origin, 2)
  const searches = log.searches.length
  fixture.step(12)
  expect(knockbackVelocity(entity)).toBeNull()
  expect(body.grounded).toBe(false)
  expect(body.desiredVelocity.x).toBeGreaterThan(2)
  expect(log.searches).toHaveLength(searches)
})

it('retries a failed Patrol route immediately after landing on a different support during hurt', async () => {
  const curb = pad('Curb', { x: -0.5, width: 1, top: 0.16 })
  const rat = mover(-0.25, 0.16, { patrol: true, dropHeight: 0.08, rigid: { stepHeight: 0.05, snapDistance: 0.15 } })
  rat.components = [...(rat.components ?? []).filter(({ type }) => type !== 'Driver'), { type: 'StateMachine', props: { role: 'patroller', ...PATROLLER_STATE_GRAPH } }]
  const fixture = await stage([FLOOR, curb, rat])
  const entity = defined(fixture.game.find('Mover'))
  const state = defined(entity.get(StateMachine))
  const world = worldOf(fixture.game)
  const log = recordSearches()
  fixture.step(4)
  const oldSupport = defined(world.navigationSupportOf(entity))
  expect(world.recordOfCollider(oldSupport)?.entity.name).toBe('Curb')
  const before = log.searches.length
  expect(before).toBeGreaterThan(0)
  const origin = fixture.game.spawn('Push source')
  origin.position.set(entity.position.x - 1, entity.position.y, entity.position.z)
  state.goto('hurt')
  knockBackFrom(entity, origin, 12)
  fixture.step(14)
  const landing = defined(world.navigationSupportOf(entity))
  expect(world.recordOfCollider(landing)?.entity.name).toBe('Floor')
  expect(state.current).toBe('hurt')
  expect(log.searches).toHaveLength(before)
  fixture.step(2)
  expect(log.searches.length).toBeGreaterThan(before)
})

it('crosses to the closer bank when the precise goal is over a void', async () => {
  const near = pad('Near bank', { x: -1.5, width: 3, top: 0, depth: 1.5 })
  const far = pad('Far bank', { x: 2.4, width: 3.2, top: 0, depth: 1.5 })
  const fixture = await stage([near, far, mover(-1.25, 0, JUMP), prey([4.5, 0.25], 0)])
  const jump = vi.spyOn(defined(fixture.game.find('Mover')?.get(RigidBody)), 'jump')
  const end = defined(run(fixture, 160).at(-1))
  expect(jump).toHaveBeenCalledTimes(1)
  expect(end.x).toBeCloseTo(3.75, 0)
  expect(end.grounded).toBe(true)
})

it('keeps the direct walking prefix when the later maneuver search runs out of work', async () => {
  const fixture = await stage([NEAR, FAR, mover(-2.25, 0)])
  fixture.step(1)
  const entity = defined(fixture.game.find('Mover'))
  const from = feetOf(entity)
  const to = { x: 2.25, y: 0, z: 0.25 }
  const world = worldOf(fixture.game)
  const terrain = world.navigationTerrain()
  vi.spyOn(world, 'navigationTerrain').mockReturnValue(terrain)
  const grid = buildNavigationGrid3d(fixture.game, { from, to, multiFloor: true, maneuver: { entity, limits: JUMP, speed: 3 } }, defined(navigationAgentOf(entity)))
  const start = { x: from.x, y: from.z, feet: from.y }
  const goal = { x: to.x, y: to.z, feet: to.y }
  const prefix = defined(defined(grid.layers).trace(start, goal))
  expect(prefix.reaches).toBe(false)
  expect(prefix.end.x).toBeGreaterThan(-0.5)
  vi.spyOn(defined(grid.maneuvers), 'edges').mockImplementation(() => { terrain.spend(65_536); return undefined })
  expect(planRoute3d(grid, start, goal)).toEqual({ kind: 'waypoints', waypoints: [prefix.end], reaches: false })
})
