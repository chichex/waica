// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, RigidBody, type Game, type SceneEntityJson } from '@waica/engine'
import { boxFile, modelled, modelledFixture } from '../../engine/src/physics-3d/test-model-collider.js'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { physicsFixture, worldOf } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { buildNavigationGrid3d, feetOf, lineIsClear, planRoute3d, Route3d, type Foothold, type NavigationGrid3d } from './index.js'
import { arena, box, planAcrossGap, planPastPlatform, prey, track, walker } from './test-route-3d.js'

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} } } }))

const AGENT = { radius: 0.4, height: 1.8, feet: -0.9, stepHeight: 0.3, maxSlope: 45 }
const UPPER = 12 * 0.18
const MULTI_FLOOR = { multiFloor: true }
const CHASE = { type: 'Chaser', props: { range: 12, speed: 3, ...MULTI_FLOOR } }

function deck(offset = 0): SceneEntityJson {
  return { ...box('Deck', [0.25, 2], [3, 0.15, 4]), position: [0.25, UPPER - 0.075, 2 + offset] }
}

/** With a seam, the last tread ends at z=0.2 and the deck starts at z=0.3, across the row centre. */
function storeys(seam = false): SceneEntityJson[] {
  const start = seam ? -2.8 : -3
  const steps = Array.from({ length: 12 }, (_, i) => box(`Step ${i}`, [0.25, start + (i + 0.5) * 0.25], [3, (i + 1) * 0.18, 0.25]))
  return [...steps, deck(seam ? 0.3 : 0)]
}

function between(game: Game, from: Foothold, to: Foothold): NavigationGrid3d {
  return buildNavigationGrid3d(game, { from: { x: from.x, y: from.feet, z: from.y }, to: { x: to.x, y: to.feet, z: to.y }, ...MULTI_FLOOR }, AGENT)
}

it.each([false, true])('leaves the goal’s column to climb 0.18 m risers on 0.25 m treads (landing seam: %s)', async (seam) => {
  const fixture = await arena([...storeys(seam), walker('Ghoul', [0.25, 1.25], CHASE), prey([0.25, 1.25], UPPER)])
  const from = { x: 0.25, y: 1.25, feet: 0 }
  const to = { ...from, feet: UPPER }
  const grid = between(fixture.game, from, to)
  const ghoul = defined(fixture.game.find('Ghoul'))
  expect(new Route3d().follow(ghoul, { x: to.x, y: to.feet, z: to.y }, MULTI_FLOOR).arrived).toBe(false)
  expect(lineIsClear(grid, from, to)).toBe(false)
  expect(planRoute3d(grid, from, to)).toMatchObject({ kind: 'waypoints', reaches: true })

  const seen = track(fixture, 'Ghoul', 420)
  expect(Math.min(...seen.map(({ z }) => z))).toBeLessThan(seam ? -2.6 : -2.8)
  expect(feetOf(ghoul).y).toBeCloseTo(UPPER, 1)
  expect(ghoul.position.z).toBeCloseTo(to.y, 0)
})

it.each([0, UPPER])('takes the bridge route at feet height %s', async (height) => {
  const ghoul = { ...walker('Ghoul', [0.25, 1.25], CHASE), position: [0.25, height + 0.9, 1.25] } satisfies SceneEntityJson
  const fixture = await arena([deck(), ghoul, prey([0.25, 3.25], height)])
  const from = { x: 0.25, y: 1.25, feet: height }
  const to = { x: 0.25, y: 3.25, feet: height }
  expect(planRoute3d(between(fixture.game, from, to), from, to)).toEqual({ kind: 'straight' })

  const end = defined(track(fixture, 'Ghoul', 90).at(-1))
  expect(end.z).toBeCloseTo(to.y, 0)
  expect(feetOf(defined(fixture.game.find('Ghoul'))).y).toBeCloseTo(height, 1)
})

it('treats a gap with a flush moving platform like an empty gap, but crosses a fixed bridge', async () => {
  const plan = await planAcrossGap('moving', true)

  expect(plan).toEqual(await planAcrossGap('none', true))
  expect(plan).toMatchObject({ kind: 'waypoints', reaches: false })
  if (plan.kind !== 'waypoints') return
  const last = defined(plan.waypoints.at(-1))
  expect(last).toMatchObject({ x: 0.25, y: 3.75 })
  expect(last.feet).toBeCloseTo(0, 3)
  expect(await planAcrossGap('fixed', true)).toEqual({ kind: 'straight' })
})

it.each(['thin', 'wide'] as const)('only checks fixed ground and headroom for a %s walker near a moving platform', async (width) => {
  expect(await planPastPlatform(true, width)).toEqual({ kind: 'straight' })
})

it('finds the two floors in the sampled columns between bridge piers', async () => {
  const bridge = { ...box('Bridge', [5, 3], [10, 0.2, 6]), position: [5, 2.5, 3] } satisfies SceneEntityJson
  const piers = [0.1, 0.25, 0.5, 0.75, 0.9].map((t) => box(`Pier ${t}`, [10 * t, 6 * t], [0.8, 2.4, 0.8]))
  const { game } = await arena([bridge, ...piers, walker('Ghoul', [2.5, 3], CHASE)])
  const under = { x: 2.5, y: 3, feet: 0 }
  const over = { ...under, feet: 2.6 }
  const grid = between(game, under, over)
  expect(lineIsClear(grid, under, over)).toBe(false)
  expect(planRoute3d(grid, under, { ...under, y: 4 })).toEqual({ kind: 'straight' })
  expect(planRoute3d(grid, over, { ...over, y: 4 })).toEqual({ kind: 'straight' })

  const ghoul = defined(game.find('Ghoul'))
  const route = new Route3d()
  route.next(ghoul, { x: over.x, y: over.feet, z: over.y }, MULTI_FLOOR)
  expect(route.follow(ghoul, { x: over.x, y: over.feet, z: over.y }, MULTI_FLOOR).arrived).toBe(false)
})

it('discards a straight plan when the goal changes floor in place', async () => {
  const { game } = await arena([deck(), walker('Ghoul', [0.25, 1.25], CHASE)])
  const under = { x: 0.25, y: 1.25, feet: 0 }
  const above = { ...under, feet: UPPER }
  const upperEnd = { ...above, y: 3.25 }
  expect(lineIsClear(between(game, under, upperEnd), under, upperEnd)).toBe(false)

  const ghoul = defined(game.find('Ghoul'))
  const route = new Route3d()
  route.next(ghoul, { x: under.x, y: 0, z: under.y }, MULTI_FLOOR)
  expect(route.follow(ghoul, { x: above.x, y: above.feet, z: above.y }, MULTI_FLOOR)).toMatchObject({ arrived: false, pending: true, way: null })
})

it('a displaced Patrol takes the ramp entrance instead of its side to return to the upper rail', async () => {
  const ramp = { ...box('Ramp', [0.25, -2], [3, 0.3, 4.8]), position: [0.25, 0.93, -2], rotation: [-30, 0, 0] } satisfies SceneEntityJson
  const rat = { ...walker('Rat', [0.25, 1.25], { type: 'Patrol', props: { axis: 'vertical', distance: 1, speed: 3, ...MULTI_FLOOR } }), position: [0.25, UPPER + 0.9, 1.25] } satisfies SceneEntityJson
  const fixture = await arena([ramp, deck(), rat])
  const from = { x: 2.25, y: -0.75, feet: 0 }
  const to = { x: 0.25, y: 1.25, feet: UPPER }
  const grid = between(fixture.game, from, to)
  expect(lineIsClear(grid, from, to)).toBe(false)
  expect(planRoute3d(grid, from, to)).toMatchObject({ kind: 'waypoints', reaches: true })

  const patrol = defined(fixture.game.find('Rat'))
  patrol.position.set(from.x, 0.9, from.y)
  const seen = track(fixture, 'Rat', 330)
  expect(Math.min(...seen.map(({ z }) => z))).toBeLessThan(-2.5)
  expect(feetOf(patrol).y).toBeCloseTo(UPPER, 1)
  expect(patrol.position.x).toBeCloseTo(to.x, 0)
})

it('stops on the nearest landing in 3D rather than walking under an unreachable balcony', async () => {
  const balcony: SceneEntityJson = { ...box('Balcony', [0.25, 5.5], [3, 0.15, 2]), position: [0.25, UPPER - 0.075, 5.5] }
  const fixture = await arena([...storeys(), balcony, walker('Ghoul', [0.25, 1.25], CHASE), prey([0.25, 5.25], UPPER)])
  const from = { x: 0.25, y: 1.25, feet: 0 }
  const to = { x: 0.25, y: 5.25, feet: UPPER }
  const plan = planRoute3d(between(fixture.game, from, to), from, to)
  expect(plan).toMatchObject({ kind: 'waypoints', reaches: false })
  if (plan.kind !== 'waypoints') return
  const last = defined(plan.waypoints.at(-1))
  expect(last).toMatchObject({ x: 0.25, y: 3.75 })
  expect(last.feet).toBeCloseTo(UPPER, 3)

  const ghoul = defined(fixture.game.find('Ghoul'))
  track(fixture, 'Ghoul', 450)
  expect(feetOf(ghoul).y).toBeCloseTo(UPPER, 1)
  expect(ghoul.position.z).toBeCloseTo(last.y, 0)
  expect(defined(ghoul.get(RigidBody)).desiredVelocity).toEqual({ x: 0, z: 0 })
})

it('uses 3D fallback even when the only overlapping floors are across a gap', async () => {
  const side = { ...box('Side passage', [3.5, 1], [3.4, 1, 14]), position: [3.5, -0.5, 1] } satisfies SceneEntityJson
  const approach = { ...box('Approach', [0.25, -4.5], [4, 1, 3]), position: [0.25, -0.5, -4.5] } satisfies SceneEntityJson
  const island = { ...box('Island', [0.25, 6.25], [2, 1, 2]), position: [0.25, -0.5, 6.25] } satisfies SceneEntityJson
  const balcony = { ...box('Balcony', [0.25, 6.25], [2, 0.15, 2]), position: [0.25, UPPER - 0.075, 6.25] } satisfies SceneEntityJson
  const fixture = await physicsFixture([side, approach, island, balcony, ...storeys()])
  fixture.step(1)
  const from = { x: 0.25, y: -3.25, feet: 0 }
  const to = { x: 0.25, y: 6.25, feet: UPPER }
  const plan = planRoute3d(between(fixture.game, from, to), from, to)

  expect(plan).toMatchObject({ kind: 'waypoints', reaches: false })
  if (plan.kind !== 'waypoints') return
  const last = defined(plan.waypoints.at(-1))
  expect(last.y).toBe(3.75)
  expect(last.feet).toBeCloseTo(UPPER, 3)
})

it('tries the adjacent tile on a 128-by-128 floor without scanning the fixed level', async () => {
  const tiles = Array.from({ length: 128 ** 2 }, (_, i): SceneEntityJson => {
    const x = i % 128 - 63.5
    const z = Math.floor(i / 128) - 63.5
    return { ...box(`Tile ${i}`, [x, z], [1, 1, 1]), position: [x, -0.5, z] }
  })
  const { game, step } = await physicsFixture([...tiles, box('Wall', [15, 15], [3, 2, 1])])
  step(1)
  const world = worldOf(game)
  const terrain = vi.spyOn(world, 'navigationTerrain')
  const query = vi.spyOn(world.raw, 'collidersWithAabbIntersectingAabb')
  const shape = vi.spyOn(world, 'navigationShape')
  const from = { x: 0.25, y: 0.25, feet: 0 }
  const to = { ...from, x: 1.25 }
  const singleFloor = buildNavigationGrid3d(game, { from: { x: from.x, y: 0, z: from.y }, to: { x: to.x, y: 0, z: to.y } }, AGENT)

  expect(planRoute3d(singleFloor, from, to)).toEqual({ kind: 'straight' })
  expect(terrain).not.toHaveBeenCalled()
  const layered = between(game, from, to)
  expect(query).not.toHaveBeenCalled()
  expect(planRoute3d(layered, from, to)).toEqual({ kind: 'straight' })
  expect(query).toHaveBeenCalled()
  expect(shape.mock.calls.length).toBeLessThan(10)
  expect(layered.outOfWork?.()).toBe(false)
})

it('keeps the verified prefix when checking a long direct line consumes the terrain budget', async () => {
  const mesh = modelled('Ground', boxFile([3000, 1, 4]), { shape: 'mesh', position: [0, -0.5, 2] })
  const fixture = await modelledFixture([mesh, deck()])
  fixture.step(1)
  const from = { x: -1400, y: 2, feet: 0 }
  const to = { ...from, x: 1400 }
  const grid = between(fixture.game, from, to)
  const plan = planRoute3d(grid, from, to)

  expect(grid.outOfWork?.()).toBe(true)
  expect(plan).toMatchObject({ kind: 'waypoints', reaches: false })
  if (plan.kind !== 'waypoints') return
  const last = defined(plan.waypoints.at(-1))
  expect(last.x).toBeGreaterThan(from.x + 1)
  expect(last.x).toBeLessThan(to.x)
  expect(last.feet).toBeCloseTo(from.feet, 3)
  expect(lineIsClear(grid, { ...last, feet: from.feet }, last)).toBe(true)
})

it('routes around a 0.25 m kerb under a bridge with only 1.90 m clearance', async () => {
  const bridge = { ...box('Bridge', [0.25, 2.25], [6, 0.2, 5]), position: [0.25, 2, 2.25] } satisfies SceneEntityJson
  const { game } = await arena([bridge, box('Kerb', [0.25, 2.25], [1, 0.25, 1])])
  const from = { x: 0.25, y: 0.75, feet: 0 }
  const to = { ...from, y: 3.75 }
  const grid = between(game, from, to)

  expect(lineIsClear(grid, from, to)).toBe(false)
  const plan = planRoute3d(grid, from, to)
  expect(plan).toMatchObject({ kind: 'waypoints', reaches: true })
  if (plan.kind !== 'waypoints') return
  expect(plan.waypoints.some((point) => Math.abs(point.x - from.x) >= 1)).toBe(true)
})

it('does not substitute another floor for an upper goal without headroom', async () => {
  const roof = { ...box('Roof', [0.25, 3], [3, 0.15, 2]), position: [0.25, UPPER + 0.95, 3] } satisfies SceneEntityJson
  const { game } = await arena([...storeys(), roof])
  const from = { x: 0.25, y: 1.25, feet: UPPER }
  const to = { x: 0.25, y: 3.25, feet: UPPER }
  const grid = between(game, from, to)

  expect(lineIsClear(grid, from, to)).toBe(false)
  expect(planRoute3d(grid, from, to)).toMatchObject({ kind: 'waypoints', reaches: false })
})
