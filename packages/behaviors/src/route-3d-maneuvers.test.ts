// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, RigidBody, StateMachine, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { physicsFixture, worldOf, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { Chaser } from './chaser.js'
import { knockBackFrom } from './knockback-3d.js'
import { MovingPlatform } from './moving-platform.js'
import { buildNavigationGrid3d, feetOf, navigationAgentOf } from './navigation-grid-3d.js'
import { PATROLLER_ROLE, PATROLLER_STATE_GRAPH, Patrol } from './patrol.js'
import { planRoute3d } from './route-3d.js'
import { box, Driver, prey, recordSearches, walker } from './test-route-3d.js'

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} }, patroller: PATROLLER_ROLE } }))
afterEach(() => vi.restoreAllMocks())

const JUMP = { jumpHeight: 0.9, jumpDistance: 2.1 }
const FLOOR = pad('Floor', { x: 0, width: 12, top: 0 })

function pad(name: string, { x, width, top, z = 0.25, depth = 4 }: { x: number; width: number; top: number; z?: number; depth?: number }): SceneEntityJson {
  return { ...box(name, [x, z], [width, 0.3, depth]), position: [x, top - 0.15, z] }
}

function mover(x: number, top: number, { patrol = false, rigid = {}, collider = {}, ...limits }: { [key: string]: unknown; patrol?: boolean; rigid?: Record<string, unknown>; collider?: Record<string, unknown> } = {}): SceneEntityJson {
  const entity = walker('Mover', [x, 0.25], { type: patrol ? 'Patrol' : 'Chaser', props: { multiFloor: true, range: 15, speed: 3, distance: 3.52, ...limits } })
  return {
    ...entity, position: [x, top + 0.9, 0.25],
    components: entity.components?.map((component) => {
      const props = component.type === 'RigidBody' ? rigid : component.type === 'Collider' ? collider : {}
      return { ...component, props: { ...component.props, ...props } }
    }),
  }
}

function stage(entities: SceneEntityJson[]): Promise<PhysicsFixture> {
  return physicsFixture(entities, { components: { Chaser, Patrol, Driver, StateMachine, MovingPlatform } })
}

function run({ game, step }: PhysicsFixture, frames: number) {
  const entity = defined(game.find('Mover'))
  const body = defined(entity.get(RigidBody))
  return Array.from({ length: frames }, () => {
    step(1)
    return { x: entity.position.x, z: entity.position.z, feet: feetOf(entity).y, grounded: body.grounded }
  })
}

it.each([true, false])('walks off a balcony only within the drop limit (%s)', async (allowed) => {
  const balcony = pad('Balcony', { x: -1, width: 2, top: 0.8 })
  const fixture = await stage([FLOOR, balcony, mover(-1.25, 0.8, { dropHeight: allowed ? 0.81 : 0.79 }), prey([1.75, 0.25], 0)])
  const end = defined(run(fixture, 150).at(-1))
  expect(end.feet).toBeCloseTo(allowed ? 0 : 0.8, 1)
  if (allowed) expect(end.x).toBeGreaterThan(1.55)
  else expect(end.x).toBeLessThan(0)
})

it('takes a shallow snapped drop without requiring an airborne step', async () => {
  const curb = pad('Curb', { x: -1, width: 2, top: 0.18 })
  const fixture = await stage([FLOOR, curb, mover(-1.25, 0.18, { dropHeight: 0.18, speed: 6, rigid: { stepHeight: 0.10, snapDistance: 0.20 } }), prey([1.75, 0.25], 0)])
  const seen = run(fixture, 150)
  expect(seen.filter(({ grounded }) => !grounded), JSON.stringify(seen.at(-1))).toEqual([])
  expect(defined(seen.at(-1)).x).toBeGreaterThan(1.55)
})

const NEAR = pad('Near', { x: -1.5, width: 3, top: 0 })
const FAR = pad('Far', { x: 2.4, width: 3.2, top: 0 })

it.each([JUMP.jumpDistance, 1e20])('aligns a Patrol off-centre and crosses a gap within the apex (range %s)', async (jumpDistance) => {
  const fixture = await stage([NEAR, FAR, mover(-1.254, 0, { patrol: true, ...JUMP, jumpDistance })])
  const { searches } = recordSearches()
  const body = defined(fixture.game.find('Mover')?.get(RigidBody))
  const jump = vi.spyOn(body, 'jump')
  const seen = run(fixture, 90)
  const airborne = seen.filter(({ grounded, feet }) => !grounded && feet > 0.06)
  expect(jump).toHaveBeenCalledTimes(1)
  expect(airborne.length).toBeGreaterThan(10)
  expect(Math.max(...airborne.map(({ feet }) => feet - 0.02))).toBeLessThanOrEqual(JUMP.jumpHeight)
  expect(Math.max(...seen.map(({ x }) => x))).toBeGreaterThan(1.95)
  expect(searches.every(({ step }) => defined(seen[step - 2]).grounded)).toBe(true)
})

it.each([
  ['height', { jumpHeight: 0.55 }], ['distance', { jumpDistance: 0.5 }], ['missing limit', { jumpDistance: undefined }],
  ['wrong type', { jumpHeight: '1.1' }], ['zero', { jumpHeight: 0 }], ['non-finite', { jumpDistance: Infinity }], ['overflow', { jumpDistance: 1e40 }],
] as const)('does not jump up a crate with %s', async (_name, override) => {
  const crate = pad('Crate', { x: 1.35, width: 1.7, top: 0.65 })
  const fixture = await stage([FLOOR, crate, mover(-1.25, 0, { ...JUMP, ...override }), prey([1.25, 0.25], 0.65)])
  const body = defined(fixture.game.find('Mover')?.get(RigidBody))
  const jump = vi.spyOn(body, 'jump')
  expect(Math.max(...run(fixture, 100).map(({ feet }) => feet))).toBeLessThan(0.15)
  expect(jump).not.toHaveBeenCalled()
})

it('jumps up a fixed crate too tall to walk onto', async () => {
  const crate = pad('Crate', { x: 1.35, width: 1.7, top: 0.65 })
  const fixture = await stage([FLOOR, crate, mover(-1.25, 0, { ...JUMP, jumpHeight: 1.1 }), prey([1.25, 0.25], 0.65)])
  const end = defined(run(fixture, 125).at(-1))
  expect(end.feet).toBeCloseTo(0.65, 1)
  expect(end.x).toBeCloseTo(1.25, 0)
})

it('rejects an obstructed arc over a flat gap', async () => {
  const lintel = pad('Lintel', { x: 0.3, width: 3, top: 2.25, depth: 5 })
  const fixture = await stage([NEAR, FAR, lintel, mover(-1.25, 0, JUMP), prey([2.25, 0.25], 0)])
  const jump = vi.spyOn(defined(fixture.game.find('Mover')?.get(RigidBody)), 'jump')
  const end = defined(run(fixture, 120).at(-1))
  expect(jump).not.toHaveBeenCalled()
  expect(end.x).toBeLessThan(0.4)
  expect(end.feet).toBeCloseTo(0, 1)
})

it('stays above a drop when the landing floor has no headroom', async () => {
  const balcony = pad('Balcony', { x: -1, width: 2, top: 1 })
  const roof = pad('Roof', { x: 1.5, width: 3, top: 1.6, depth: 5 })
  const fixture = await stage([FLOOR, balcony, roof, mover(-1.25, 1, { dropHeight: 1 }), prey([1.75, 0.25], 0)])
  const end = defined(run(fixture, 150).at(-1))
  expect(end.feet).toBeCloseTo(1, 1)
  expect(end.x).toBeLessThan(0)
})

it('takes the strictly shorter walk down stairs when it could drop off the side', async () => {
  const balcony = pad('Balcony', { x: -1, width: 2, top: 0.7 })
  const ground = pad('Wider floor', { x: 0, width: 12, top: 0, depth: 8 })
  const stairs = [0.54, 0.36, 0.18].map((top, i) => pad(`Tread ${i}`, { x: 0.25 + i * 0.5, width: 0.5, top, depth: 2 }))
  const fixture = await stage([ground, balcony, ...stairs, mover(-1.25, 0.7, { dropHeight: 0.75 }), prey([2.25, 0.25], 0)])
  const seen = run(fixture, 125)
  expect(seen.every(({ z }) => Math.abs(z - 0.25) < 0.03), JSON.stringify(seen.at(-1))).toBe(true)
  for (const top of [0.54, 0.36, 0.18]) expect(seen.some(({ feet, grounded }) => Math.abs(feet - top - 0.02) < 0.02 && grounded)).toBe(true)
  expect(defined(seen.at(-1)).x).toBeGreaterThan(2)
})

it('jumps a gap instead of taking the longer walk over a side bridge', async () => {
  const bridge = pad('Side bridge', { x: 0.4, width: 1, top: 0, z: 1.7, depth: 1 })
  const runToGoal = async (limits: Record<string, number>) => {
    const fixture = await stage([NEAR, FAR, bridge, mover(-1.25, 0, limits), prey([2.25, 0.25], 0)])
    const jump = vi.spyOn(defined(fixture.game.find('Mover')?.get(RigidBody)), 'jump')
    const seen = run(fixture, 180)
    expect(defined(seen.at(-1)).x).toBeGreaterThan(2)
    return { jump: jump.mock.calls.length, detour: Math.max(...seen.map(({ z }) => z)) }
  }
  const faster = await runToGoal({ jumpHeight: 0.9, jumpDistance: 1e20 })
  expect(faster.jump).toBe(1)
  expect(faster.detour).toBeCloseTo(0.25, 3)
  expect((await runToGoal({})).detour).toBeGreaterThan(1.1)
})

it('does not select a near start cell that is across an unwalkable gap', async () => {
  const ledge = pad('Narrow ledge', { x: 0.46, width: 0.08, top: 0 })
  const entity = mover(0.46, 0, { jumpHeight: 0.3, jumpDistance: 0.15, collider: { radius: 0.045 } })
  const far = pad('Far side', { x: 2.33, width: 3.34, top: 0 })
  const fixture = await stage([ledge, far, entity, prey([1.25, 0.25], 0)])
  const seen = run(fixture, 100)
  expect(seen.every(({ x, grounded }) => x < 0.51 && grounded)).toBe(true)
})

it('does not launch a cached jump after the live limits no longer allow it', async () => {
  const fixture = await stage([NEAR, FAR, mover(-1.25, 0, JUMP), prey([2.25, 0.25], 0)])
  const entity = defined(fixture.game.find('Mover'))
  const jump = vi.spyOn(defined(entity.get(RigidBody)), 'jump')
  const log = recordSearches()
  fixture.step(3)
  expect(log.searches).toHaveLength(1)
  defined(entity.get(Chaser)).jumpDistance = 0.25
  fixture.step(100)
  expect(jump).not.toHaveBeenCalled()
  expect(entity.position.x).toBeLessThan(0.4)
})

it('replays both a drop and a jump position by position and support by support', async () => {
  const balcony = pad('Balcony', { x: -2, width: 2, top: 0.8 })
  const landing = pad('Landing', { x: -1.75, width: 3.5, top: 0 })
  const entities = [balcony, landing, FAR, mover(-1.75, 0.8, { ...JUMP, dropHeight: 0.81 }), prey([2.25, 0.25], 0)]
  const first = await stage(entities)
  const jump = vi.spyOn(defined(first.game.find('Mover')?.get(RigidBody)), 'jump')
  const seen = run(first, 220)
  expect(seen.some(({ grounded, x }) => !grounded && x < 0)).toBe(true)
  expect(jump).toHaveBeenCalledTimes(1)
  expect(defined(seen.at(-1)).x).toBeGreaterThan(2)
  expect(run(await stage(entities), 220)).toEqual(seen)
})

it('does not search or correct its jump when Patrol resumes its rail before landing', async () => {
  const rat = mover(-1.27, 0, { patrol: true, ...JUMP })
  rat.components = [...(rat.components ?? []).filter(({ type }) => type !== 'Driver'), { type: 'StateMachine', props: { role: 'patroller', ...PATROLLER_STATE_GRAPH } }]
  const fixture = await stage([NEAR, FAR, rat])
  const entity = defined(fixture.game.find('Mover'))
  const state = defined(entity.get(StateMachine))
  const body = defined(entity.get(RigidBody))
  const log = recordSearches()
  let launched = false
  for (let i = 0; i < 65 && !launched; i += 1) launched = !defined(run(fixture, 1)[0]).grounded
  expect(launched).toBe(true)
  const origin = fixture.game.spawn('Push source')
  origin.position.set(entity.position.x + 1, entity.position.y, entity.position.z - 0.25)
  knockBackFrom(entity, origin, 2)
  const before = log.searches.length
  state.goto('hurt')
  fixture.step(15)
  expect(state.current).toBe('walk')
  expect(body.grounded).toBe(false)
  fixture.step(1)
  expect(body.desiredVelocity).toEqual({ x: 0, z: 0 })
  expect(log.searches).toHaveLength(before)
  for (let i = 0; i < 90 && !body.grounded; i += 1) fixture.step(1)
  expect(body.grounded).toBe(true)
  expect(log.searches).toHaveLength(before)
  fixture.step(1)
  expect(log.searches.length).toBeGreaterThan(before)
})

it.each(['moving platform', 'dynamic body', 'child'] as const)('does not plan from or onto a %s', async (kind) => {
  for (const departure of [true, false]) {
    const ground = departure ? NEAR : FAR
    const components = ground.components ?? []
    const moving: SceneEntityJson = kind === 'child' ? { ...ground, parent: 'Carrier' } : {
      ...ground,
      components: [...components, kind === 'moving platform' ? { type: 'MovingPlatform', props: { path: [[0, 0, 0], [0, 0, 1]], pause: 20 } } :
        { type: 'RigidBody', props: { gravityScale: 0 } }],
    }
    const fixture = await stage([{ name: 'Carrier' }, moving, departure ? FAR : NEAR, mover(-0.75, 0, JUMP)])
    fixture.step(1)
    const entity = defined(fixture.game.find('Mover'))
    const from = feetOf(entity)
    const to = { x: 1.25, y: 0, z: 0.25 }
    const grid = buildNavigationGrid3d(fixture.game, { from, to, multiFloor: true, maneuver: { entity, limits: JUMP, speed: 3 } }, defined(navigationAgentOf(entity)))
    expect(planRoute3d(grid, { x: from.x, y: from.z, feet: from.y }, { x: to.x, y: to.z, feet: to.y })).toMatchObject({ kind: 'waypoints', reaches: false })
    if (departure) expect(grid.maneuvers).toBeUndefined()
  }
})

it('does not plan a take-off from a platform almost flush with a nearby fixed cell', async () => {
  const floor = pad('Fixed floor', { x: -1.7, width: 2.6, top: 0 })
  const deck = pad('Deck', { x: -0.45, width: 1.3, top: 0.02 })
  deck.components = [...(deck.components ?? []), { type: 'MovingPlatform', props: { path: [[0, 0, 0], [0, 0, 1]] } }]
  const fixture = await stage([floor, deck, FAR, mover(-0.72, 0.02, JUMP)])
  fixture.step(1)
  const entity = defined(fixture.game.find('Mover'))
  const from = feetOf(entity)
  const to = { x: 1.25, y: 0, z: 0.25 }
  const grid = buildNavigationGrid3d(fixture.game, { from, to, multiFloor: true, maneuver: { entity, limits: JUMP, speed: 3 } }, defined(navigationAgentOf(entity)))
  const support = defined(worldOf(fixture.game).navigationSupportOf(entity))
  expect(worldOf(fixture.game).recordOfCollider(support)?.entity.name).toBe('Deck')
  expect(grid.maneuvers).toBeUndefined()
})

it('charges huge-radius candidate visits inside the window, even with a warm floor cache', async () => {
  const fixture = await stage([NEAR, FAR, mover(-0.75, 0, JUMP)])
  fixture.step(1)
  const world = worldOf(fixture.game)
  const terrain = world.navigationTerrain()
  vi.spyOn(world, 'navigationTerrain').mockReturnValue(terrain)
  const entity = defined(fixture.game.find('Mover'))
  const from = feetOf(entity)
  const to = { x: 1.25, y: 0, z: 0.25 }
  const grid = buildNavigationGrid3d(fixture.game, { from, to, multiFloor: true, maneuver: { entity, limits: { ...JUMP, jumpDistance: 1e20 }, speed: 3 } }, defined(navigationAgentOf(entity)))
  const layers = defined(grid.layers)
  const start = defined(grid.cellAt({ x: from.x, y: from.z }))
  // Prime every column, then leave enough work for only a small part of the search.
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) layers.levelsAt({ column, row })
  }
  const rings = defined(grid.maneuvers?.edges(grid, layers, start))
  expect(rings.maxRing).toBeLessThan(Math.max(grid.rows, grid.columns))
  const visits = vi.spyOn(layers, 'levelsAt')
  let remaining = 60
  const charge = terrain.spend.bind(terrain)
  vi.spyOn(terrain, 'spend').mockImplementation((units = 1) => {
    remaining -= units
    return remaining >= 0 ? charge(units) : charge(65_536)
  })
  const edges = Array.from({ length: rings.maxRing }, (_, i) => [...rings.atRing(i + 1)]).flat()
  expect(edges).toEqual([])
  expect(terrain.exhausted).toBe(true)
  expect(visits.mock.calls.length).toBeLessThan(60)
  expect(visits.mock.calls.every(([cell]) => grid.cellCenter(cell) !== null)).toBe(true)
})
