// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { RigidBody, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { worldOf, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { MAX_FOOTING_CHECKS } from './mover-avoidance-3d.js'
import { FOOTING_WORK } from './mover-footing-3d.js'
import * as neighbors from './mover-neighbors-3d.js'
import { Driver, scheduledArena, walker } from './test-route-3d.js'

use3dTestEnvironment()
afterEach(() => vi.restoreAllMocks())

function patrol(name: string, at: [number, number]): SceneEntityJson {
  return walker(name, at, { type: 'Patrol', props: { distance: 4, speed: 3, avoidMovers: true } })
}

function park({ game }: PhysicsFixture, entities: readonly SceneEntityJson[]): void {
  for (const { name } of entities) defined(game.find(name)?.get(Driver)).active = false
}

it('measures the maximum work per mover and step with 50 opted-in bodies and 11 active drivers', async () => {
  const dense = Array.from({ length: 29 }, (_, i) => patrol(`Crowd ${i}`, [1.15 + (i % 5) * 0.84, 0.1 + Math.floor(i / 5) * 0.84]))
  const sentries = Array.from({ length: 10 }, (_, i) => patrol(`Sentry ${i}`, [-10.4, -16 + 3.4 * i]))
  const movers = Array.from({ length: 10 }, (_, i) => patrol(`Walker ${i}`, [-12, -16 + 3.4 * i]))
  const fixture = await scheduledArena([patrol('First', [0.2, 0]), ...dense, ...movers, ...sentries])
  park(fixture, [...dense, ...sentries])
  const scan = vi.spyOn(neighbors, 'nearbyMovers')
  const checks = measureFooting(fixture)
  const first = defined(fixture.game.find('First'))
  let keptOriginal = false
  for (let step = 0; step < 25; step += 1) {
    const start = scan.mock.results.length
    fixture.step(1)
    const overflow = scan.mock.results.slice(start).some((result) =>
      result.type === 'return' && result.value.self?.entity === first && result.value.exhausted)
    if (!overflow) continue
    const { x, z } = defined(first.get(RigidBody)).desiredVelocity
    keptOriginal ||= x === 3 && z === 0
  }
  expect(keptOriginal).toBe(true)
  const scanned = scan.mock.results.flatMap((result) => result.type === 'return' ? [result.value] : [])
  expect(Math.max(...scanned.map(({ visits }) => visits))).toBe(neighbors.MAX_MOVER_VISITS)
  expect(Math.max(...scanned.map(({ neighbors }) => neighbors.length))).toBe(neighbors.MAX_MOVER_NEIGHBORS)
  const max = maxima(checks)
  expect(max).toEqual({ queries: 1, visits: 3, casts: 3, totalQueries: 4, work: 7 })
  expect(max.queries).toBeLessThanOrEqual(MAX_FOOTING_CHECKS)
  expect(max.work).toBeLessThanOrEqual(FOOTING_WORK)
})

it('keeps the original ask when untagged colliders exhaust the footing budget', async () => {
  const sensors: SceneEntityJson[] = Array.from({ length: 60 }, (_, i) => ({
    name: `Sensor ${i}`, position: [-2, 0.5, 0], components: [{ type: 'Collider', props: { size: [1, 1, 1], sensor: true } }],
  }))
  const blocker = patrol('First', [-0.4, 0])
  const fixture = await scheduledArena([blocker, patrol('Walker', [-2, 0]), ...sensors])
  park(fixture, [blocker])
  const scan = vi.spyOn(neighbors, 'nearbyMovers')
  const checks = measureFooting(fixture)
  fixture.step(3)
  expect(scan.mock.results.at(-1)?.value).toMatchObject({ exhausted: false })
  expect(checks).toEqual([{ queries: 1, visits: FOOTING_WORK - 1, work: FOOTING_WORK }])
  expect(defined(fixture.game.find('Walker')?.get(RigidBody)).desiredVelocity).toEqual({ x: 3, z: 0 })
})

interface FootingWork { queries: number; visits: number; work: number }

/** Each local terrain view belongs to one mover's steering decision in one step. */
function measureFooting(fixture: PhysicsFixture): FootingWork[] {
  const world = worldOf(fixture.game)
  const create = world.navigationTerrain.bind(world)
  const gather = world.raw.collidersWithAabbIntersectingAabb.bind(world.raw)
  const totals: FootingWork[] = []
  let current: FootingWork | undefined
  vi.spyOn(world.raw, 'collidersWithAabbIntersectingAabb').mockImplementation((at, half, visit) => {
    gather(at, half, (collider) => {
      if (current) current.visits += 1
      return visit(collider)
    })
  })
  vi.spyOn(world, 'navigationTerrain').mockImplementation(() => {
    const terrain = create()
    const total = { queries: 0, visits: 0, work: 0 }
    const spend = terrain.spend.bind(terrain)
    const footing = terrain.walkFooting.bind(terrain)
    totals.push(total)
    vi.spyOn(terrain, 'spend').mockImplementation((units = 1) => {
      if (!spend(units)) return false
      total.work += units
      return true
    })
    vi.spyOn(terrain, 'walkFooting').mockImplementation((entity, probe) => {
      total.queries += 1
      current = total
      try { return footing(entity, probe) } finally { current = undefined }
    })
    return terrain
  })
  return totals
}

function maxima(checks: FootingWork[]) {
  return {
    queries: Math.max(...checks.map(({ queries }) => queries)),
    visits: Math.max(...checks.map(({ visits }) => visits)),
    // Each unit that isn't a scan or a visited collider is a body cast or a centre ray.
    casts: Math.max(...checks.map(({ queries, visits, work }) => work - queries - visits)),
    totalQueries: Math.max(...checks.map(({ visits, work }) => work - visits)),
    work: Math.max(...checks.map(({ work }) => work)),
  }
}
