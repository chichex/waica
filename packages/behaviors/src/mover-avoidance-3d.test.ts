// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Component, installArchetype, RigidBody, StateMachine, type Entity, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { physicsFixture, worldOf, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { knockBackFrom } from './knockback-3d.js'
import { CENTER_FOOTING_RADIUS, MAX_FOOTING_CHECKS } from './mover-avoidance-3d.js'
import * as neighbors from './mover-neighbors-3d.js'
import { Patrol } from './patrol.js'
import { box, Driver, prey, recordSearches, scheduledArena, walker } from './test-route-3d.js'

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The player', states: {} } } }))
afterEach(() => vi.restoreAllMocks())

const bodyOf = (entity: Entity) => defined(entity.get(RigidBody))
const find = (fixture: PhysicsFixture, name: string) => defined(fixture.game.find(name))

function patrol(name: string, at: [number, number], distance = 4): SceneEntityJson {
  return walker(name, at, { type: 'Patrol', props: { distance, speed: 3, avoidMovers: true } })
}

function chase(name: string, at: [number, number]): SceneEntityJson {
  return walker(name, at, { type: 'Chaser', props: { range: 20, speed: 3, avoidMovers: true } })
}

function solidPlayer(at: [number, number]): SceneEntityJson {
  return walker('Traveler', at, defined(prey(at).components?.[0]))
}

it('spreads three Chasers through a door into reach of a solid player', async () => {
  const fixture = await scheduledArena([
    chase('One', [-0.1, -2.2]), chase('Two', [0.72, -2.3]), chase('Three', [0.15, -3.35]),
    box('Left wall', [-5.15, 0], [8, 2, 0.25]), box('Right wall', [5.15, 0], [8, 2, 0.25]),
    solidPlayer([0, 3.5]),
  ])
  const group = ['One', 'Two', 'Three'].map((name) => find(fixture, name))
  const throughDoor = new Set<Entity>()
  const arrived = new Set<Entity>()
  for (let step = 0; step < 430 && arrived.size < group.length; step += 1) {
    fixture.step(1)
    for (const entity of group) {
      const { x, z } = entity.position
      if (Math.abs(z) < 0.2 && Math.abs(x) < 1.15) throughDoor.add(entity)
      // A useful arrival zone outside the player's solid capsule, short of a two-body queue.
      if (throughDoor.has(entity) && Math.hypot(x, z - 3.5) < 1.45) arrived.add(entity)
    }
  }
  expect([...arrived].map(({ name }) => name).sort()).toEqual(['One', 'Three', 'Two'])
})

async function opposing(level: SceneEntityJson[]): Promise<PhysicsFixture> {
  const fixture = await scheduledArena([patrol('Eastbound', [-3.4, 0], 6.9), patrol('Westbound', [0, 0], 3.5), ...level])
  find(fixture, 'Westbound').position.x = 3.5
  return fixture
}

function traceCrossing(fixture: PhysicsFixture, steps: number) {
  const east = find(fixture, 'Eastbound')
  const west = find(fixture, 'Westbound')
  return Array.from({ length: steps }, () => {
    fixture.step(1)
    return [east, west].map((entity) => {
      const { x, z } = entity.position
      return { x, z, ask: { ...bodyOf(entity).desiredVelocity }, facing: defined(entity.get(Patrol)).getAnimationFacing() }
    })
  })
}

it('passes head on in a wide corridor without turning either Patrol around', async () => {
  const fixture = await opposing([box('North', [0, -1.65], [12, 2, 1]), box('South', [0, 1.65], [12, 2, 1])])
  const trace = traceCrossing(fixture, 210)
  const east = trace.map((step) => defined(step[0]))
  const west = trace.map((step) => defined(step[1]))
  const passed = trace.findIndex(([a, b]) => a && b && a.x > 1.5 && b.x < -1.5)
  expect(passed, brief(trace)).toBeGreaterThan(0)
  expect(east.slice(0, passed).some(({ x, facing }) => x < 1.5 && facing !== 'e')).toBe(false)
  expect(west.slice(0, passed).every(({ facing }) => facing === 'w')).toBe(true)
  expect(Math.max(...east.map(({ z }) => z))).toBeGreaterThan(0.15)
  expect(Math.min(...west.map(({ z }) => z))).toBeLessThan(-0.35)
})

it('lets the first mover through a short single-file opening while the other waits outside, repeatably', async () => {
  const level = [box('North jamb', [0, -10.675], [1.2, 2, 20]), box('South jamb', [0, 10.675], [1.2, 2, 20])]
  const trace = traceCrossing(await opposing(level), 230)
  expect(traceCrossing(await opposing(level), 230)).toEqual(trace)
  const westWait = trace.findIndex(([east, west]) => !!east && !!west && east.x < west.x && east.ask.x > 0 &&
    west.ask.x === 0 && west.ask.z === 0 && west.x > 0.6 && west.facing === 'w')
  const eastArrives = trace.findIndex(([east]) => !!east && east.x > 2)
  const westArrives = trace.findIndex(([, west]) => !!west && west.x < -2)
  expect(westWait, brief(trace)).toBeGreaterThan(0)
  expect(eastArrives, brief(trace)).toBeGreaterThan(westWait)
  expect(westArrives, brief(trace)).toBeGreaterThan(eastArrives)
  expect(trace.slice(westWait, westArrives).every(([, west]) => west?.facing === 'w')).toBe(true)
})

function brief(trace: ReturnType<typeof traceCrossing>): string {
  return JSON.stringify(trace.filter((_, i) => i % 15 === 14).map((step) => step.map(({ x, z, ask }) =>
    [x, z, ask.x, ask.z].map((n) => Math.round(n * 100) / 100))))
}

it('leans around the player by role, not name, and replans from the resulting pose', async () => {
  const fixture = await scheduledArena([patrol('Walker', [-2, 0], 6), solidPlayer([0, -0.16])])
  const mover = find(fixture, 'Walker')
  const log = recordSearches()
  const ask = () => bodyOf(mover).desiredVelocity
  for (let step = 0; step < 40 && Math.abs(ask().z) < 0.1; step += 1) fixture.step(1)
  expect(Math.abs(ask().z)).toBeGreaterThan(0.1)
  expect(mover.position.z).not.toBe(0)
  expect(log.searches.at(-1)).toMatchObject({ name: 'Walker', goal: 4 })
  expect(log.origins.at(-1)).toMatchObject({ x: mover.position.x, z: mover.position.z })
  fixture.step(125)
  expect(mover.position.x).toBeGreaterThan(2)
})

it('stays at the pose reached after a lean until its existing search turn is served', async () => {
  const fixture = await scheduledArena([
    patrol('First search', [-9, -9]), patrol('Second search', [-9, 9]), patrol('Walker', [-2, 0], 6), solidPlayer([0, -0.16]),
  ])
  const ahead = ['First search', 'Second search'].map((name) => defined(find(fixture, name).get(Driver)))
  for (const driver of ahead) driver.active = false
  const mover = find(fixture, 'Walker')
  const log = recordSearches()
  fixture.step(2)
  for (const driver of ahead) driver.active = true
  fixture.step(1)
  expect(bodyOf(mover).desiredVelocity.z).toBeGreaterThan(0.1)
  const { x, z } = mover.position
  expect(log.searches.at(-1)).toMatchObject({ name: 'First search', step: 3 })
  fixture.step(1)
  expect(bodyOf(mover).desiredVelocity).toEqual({ x: 0, z: 0 })
  expect(log.searches.at(-1)).toMatchObject({ name: 'Second search', step: 4 })
  fixture.step(1)
  expect(bodyOf(mover).desiredVelocity).toEqual({ x: 0, z: 0 })
  expect(log.searches.at(-1)).toMatchObject({ name: 'Walker', step: 5, goal: 4 })
  expect(log.origins.at(-1)).toMatchObject({ x, z })
})

it('a later brake and an active knockback still win over steering', async () => {
  class Brake extends Component {
    static override updateAfter = ['Driver']
    lateralAsk = 0
    override onUpdate(): void {
      const body = bodyOf(this.entity)
      this.lateralAsk = body.desiredVelocity.z
      body.desiredVelocity = { x: 0, z: 0 }
    }
  }
  const fixture = await scheduledArena([patrol('Walker', [-2, 0], 6), solidPlayer([0, -0.16])])
  const mover = find(fixture, 'Walker')
  fixture.step(2)
  const brake = mover.add(Brake)
  fixture.step(1)
  expect(brake.lateralAsk).toBeGreaterThan(0.1)
  expect(bodyOf(mover).desiredVelocity).toEqual({ x: 0, z: 0 })
  expect(mover.position.z).toBe(0)
  const source = fixture.game.spawn('Hit')
  source.position.copy(mover.position).z -= 1
  knockBackFrom(mover, source, 2)
  fixture.step(1)
  expect(brake.lateralAsk).toBe(2)
})

it('rejects a lean that would lose footing at the edge', async () => {
  const floor = { ...box('Narrow deck', [0, 0], [10, 1, 1.15]), position: [0, -0.5, 0] } satisfies SceneEntityJson
  const fixture = await physicsFixture([floor, patrol('Walker', [-2, 0.1], 5), solidPlayer([0, -0.1])], {
    components: { Patrol, Driver, StateMachine },
  })
  const mover = find(fixture, 'Walker')
  const heights = Array.from({ length: 100 }, () => { fixture.step(1); return mover.position.y })
  expect(Math.min(...heights), mover.position.toArray().join(',')).toBeGreaterThan(0.88)
  expect(mover.position.z).toBeLessThan(0.65)
})

it('bounds neighbor visits and footing checks with 50 real movers, keeping the ask on overflow', async () => {
  const dense = [patrol('First', [0.2, 0]), ...Array.from({ length: 29 }, (_, i) =>
    patrol(`Crowd ${i}`, [1.15 + (i % 5) * 0.84, 0.1 + Math.floor(i / 5) * 0.84]))]
  const pairs = Array.from({ length: 10 }, (_, i) => [patrol(`Walker ${i}`, [-12, -16 + 3.4 * i]), patrol(`Sentry ${i}`, [-10.4, -16 + 3.4 * i])])
  const movers = [...dense, ...pairs.flat()]
  const fixture = await scheduledArena(movers)
  for (const { name } of [...dense.slice(1), ...pairs.map((pair) => defined(pair[1]))]) defined(find(fixture, name).get(Driver)).active = false
  const scan = vi.spyOn(neighbors, 'nearbyMovers')
  const foot = vi.spyOn(worldOf(fixture.game), 'navigationFooting')
  const casts = vi.spyOn(fixture.game.query, 'cast')
  const metrics = measure(fixture, { scan, foot })
  const centers = casts.mock.calls.filter(([volume]) => volume.shape === 'sphere' && volume.radius === CENTER_FOOTING_RADIUS)
  expect(centers.length).toBeGreaterThan(0)
  expect(metrics).toEqual({ visits: 24, candidates: 6, probes: 1, fallbacks: 1 })
  expect(metrics.visits).toBeLessThanOrEqual(neighbors.MAX_MOVER_VISITS)
  expect(metrics.candidates).toBeLessThanOrEqual(neighbors.MAX_MOVER_NEIGHBORS)
  expect(metrics.probes).toBeLessThanOrEqual(MAX_FOOTING_CHECKS)
})

function measure(fixture: PhysicsFixture, { scan, foot }: {
  scan: MockInstance<typeof neighbors.nearbyMovers>
  foot: MockInstance<ReturnType<typeof worldOf>['navigationFooting']>
}) {
  const max = { visits: 0, candidates: 0, probes: 0, fallbacks: 0 }
  for (let step = 0; step < 25; step += 1) {
    scan.mockClear()
    foot.mockClear()
    fixture.step(1)
    const byMover = new Map<Entity, number>()
    for (const [{ entity }] of foot.mock.calls) byMover.set(entity, (byMover.get(entity) ?? 0) + 1)
    max.probes = Math.max(max.probes, ...byMover.values())
    for (const result of scan.mock.results) {
      if (result.type !== 'return') continue
      const value = result.value
      max.visits = Math.max(max.visits, value.visits)
      max.candidates = Math.max(max.candidates, value.neighbors.length)
      if (value.exhausted && value.self && !byMover.has(value.self.entity) && keepsFirstAsk(value.self.entity)) max.fallbacks += 1
    }
  }
  return max
}

function keepsFirstAsk(entity: Entity): boolean {
  const { x, z } = bodyOf(entity).desiredVelocity
  return entity.name === 'First' && x === 3 && z === 0
}
