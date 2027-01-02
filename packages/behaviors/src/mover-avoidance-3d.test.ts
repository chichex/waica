// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Collider, Component, installArchetype, RigidBody, SIMULATION_STEP, StateMachine, type Entity, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { knockBackFrom } from './knockback-3d.js'
import * as steering from './mover-avoidance-3d.js'
import * as footing from './mover-footing-3d.js'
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

function chase(name: string, at: [number, number], avoidMovers: boolean): SceneEntityJson {
  return walker(name, at, { type: 'Chaser', props: { range: 20, speed: 3, avoidMovers } })
}

function solidPlayer(at: [number, number]): SceneEntityJson {
  return walker('Traveler', at, defined(prey(at).components?.[0]))
}

it.each<[string, string[], boolean]>([
  ['walks straight through', ['people'], true],
  ['leans aside from', [], false],
])('%s a mover it names or not in passesThrough (issue #569)', async (_what, passesThrough, straight) => {
  const colliderWith = (entity: SceneEntityJson, props: Record<string, unknown>): SceneEntityJson => ({
    ...entity,
    components: (entity.components ?? []).map((component) =>
      component.type === 'Collider' ? { ...component, props: { ...component.props, ...props } } : component,
    ),
  })
  const dog = colliderWith(patrol('Dog', [-2, 0]), { passesThrough })
  const sentry = colliderWith(walker('Sentry', [0, 0], { type: 'Patrol', props: { speed: 0, avoidMovers: true } }), { layer: 'people' })
  const fixture = await scheduledArena([dog, sentry])
  let aside = 0

  for (let step = 0; step < 60; step += 1) {
    fixture.step(1)
    aside = Math.max(aside, Math.abs(find(fixture, 'Dog').position.z))
  }

  expect(aside < 0.01).toBe(straight)
  if (straight) expect(find(fixture, 'Dog').position.x).toBeGreaterThan(0.5)
})

it('walks straight through a mover whose Collider is off (issue #573)', async () => {
  const sentry = walker('Sentry', [0, 0], { type: 'Patrol', props: { speed: 0, avoidMovers: true } })
  const fixture = await scheduledArena([patrol('Dog', [-2, 0]), sentry])
  defined(find(fixture, 'Sentry').get(Collider)).enabled = false
  const dog = find(fixture, 'Dog')
  let aside = 0

  for (let step = 0; step < 60; step += 1) {
    fixture.step(1)
    aside = Math.max(aside, Math.abs(dog.position.z))
  }

  expect(aside).toBeLessThan(0.01)
  expect(dog.position.x).toBeGreaterThan(0.5)
})

it('spreads three Chasers through a door into reach of a solid player', async () => {
  const enabled = await throughDoor(true)
  expect(enabled.names).toEqual(['One', 'Three', 'Two'])
  expect(enabled.spread).toBeGreaterThan(1.2)
  expect((await throughDoor(false)).names.length).toBeLessThan(3)
})

async function throughDoor(avoidMovers: boolean) {
  const fixture = await scheduledArena([
    chase('One', [-0.1, -2.2], avoidMovers), chase('Two', [0.72, -2.3], avoidMovers), chase('Three', [0.15, -3.35], avoidMovers),
    box('Left wall', [-5.15, 0], [8, 2, 0.25]), box('Right wall', [5.15, 0], [8, 2, 0.25]), solidPlayer([0, 3.5]),
  ])
  const group = ['One', 'Two', 'Three'].map((name) => find(fixture, name))
  const crossed = new Set<Entity>()
  const arrived = new Set<Entity>()
  for (let step = 0; step < 430 && arrived.size < group.length; step += 1) {
    fixture.step(1)
    for (const entity of group) {
      const { x, z } = entity.position
      if (Math.abs(z) < 0.2 && Math.abs(x) < 1.15) crossed.add(entity)
      // A useful arrival zone outside the player's solid capsule, short of a two-body queue.
      if (crossed.has(entity) && Math.hypot(x, z - 3.5) < 1.58) arrived.add(entity)
    }
  }
  const xs = group.map(({ position }) => position.x)
  return { names: [...arrived].map(({ name }) => name).sort(), spread: Math.max(...xs) - Math.min(...xs) }
}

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
  expect(trace.some(([a, b]) => !!a && !!b && Math.abs(a.x - b.x) < 0.3 && Math.abs(a.z - b.z) > 0.7)).toBe(true)
})

it('tries the open side when a wall stops the preferred lean', async () => {
  // Small steps keep the footing probe on the floor even when the controller clips the lean.
  const slow = (name: string, x: number) => walker(name, [x, -0.24], { type: 'Patrol', props: { distance: 4, speed: 0.75, avoidMovers: true } })
  const fixture = await scheduledArena([
    slow('Eastbound', -1.1), slow('Westbound', 1.1), box('Wall beside both walkers', [0, 0.67], [12, 2, 1]),
  ])
  const west = find(fixture, 'Westbound')
  defined(west.get(Driver)).active = false
  bodyOf(west).desiredVelocity = { x: -0.75, z: 0 }
  const trace = traceCrossing(fixture, 370)
  const stoppedLean = trace.findIndex(([east], step) => {
    const before = trace[step - 1]?.[0]
    return east && before && east.ask.z > 0.1 && (east.z - before.z) < 0.1 * east.ask.z * SIMULATION_STEP
  })
  const oppositeLean = trace.findIndex(([east], step) => step > stoppedLean && !!east && east.ask.z < -0.1)
  const passed = trace.findIndex(([east, west]) => !!east && !!west && east.x > 1.5 && west.x < -1.5)
  expect(stoppedLean, brief(trace)).toBeGreaterThan(0)
  expect(oppositeLean, brief(trace)).toBe(stoppedLean + 1)
  expect(passed, brief(trace)).toBeGreaterThan(oppositeLean)
  expect(trace.slice(0, passed).every(([east]) => east?.facing === 'e')).toBe(true)
})

it('lets the first mover through a short single-file opening while the other waits outside, repeatably', async () => {
  const level = [box('North jamb', [0, -10.675], [1.2, 2, 20]), box('South jamb', [0, 10.675], [1.2, 2, 20])]
  const fixture = await opposing(level)
  const waits = recordWaits(find(fixture, 'Westbound'))
  const trace = traceCrossing(fixture, 230)
  expect(traceCrossing(await opposing(level), 230)).toEqual(trace)
  const eastClears = trace.findIndex(([east]) => !!east && east.x > 1)
  const westWait = [...waits].find((index) => index < eastClears) ?? -1
  const eastArrives = trace.findIndex(([east]) => !!east && east.x > 2)
  const westArrives = trace.findIndex(([, west]) => !!west && west.x < -2)
  expect(westWait, brief(trace)).toBeGreaterThan(0)
  expect(trace[westWait]?.[1]?.ask).toEqual({ x: 0, z: 0 })
  // The primary collider is 0.4 past its origin. Keep the whole body beyond the jamb at 0.6.
  expect(trace.slice(westWait, eastClears).every(([, west]) => !!west && west.x > 1)).toBe(true)
  expect(eastArrives, brief(trace)).toBeGreaterThan(eastClears)
  expect(westArrives, brief(trace)).toBeGreaterThan(eastArrives)
  expect(trace.slice(westWait, westArrives).every(([, west]) => west?.facing === 'w')).toBe(true)
})

function recordWaits(mover: Entity): Set<number> {
  const waits = new Set<number>()
  const avoid = steering.avoidMover
  vi.spyOn(steering, 'avoidMover').mockImplementation((entity, ...input) => {
    const correction = avoid(entity, ...input)
    if (entity === mover && correction?.kind === 'wait') waits.add(Math.round(entity.game.time.now / SIMULATION_STEP) - 1)
    return correction
  })
  return waits
}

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

it.each([0, 0.35])('rejects a lean that loses footing below the Collider centre (offset %s)', async (offset) => {
  const floor = { ...box('Narrow deck', [0, 0], [10, 1, 1.15]), position: [0, -0.5, 0] } satisfies SceneEntityJson
  const walker = patrol('Walker', [-2, 0.1], 5)
  walker.components = walker.components?.map((component) => component.type === 'Collider' ?
    { ...component, props: { ...component.props, offset: [0, 0, offset] } } : component)
  const fixture = await physicsFixture([floor, walker, solidPlayer([0, -0.1])], { components: { Patrol, Driver, StateMachine } })
  const mover = find(fixture, 'Walker')
  const centre = () => defined(worldShape(fixture, mover)).translation().z
  const trace = Array.from({ length: 100 }, () => { fixture.step(1); return { y: mover.position.y, z: centre() } })
  expect(Math.min(...trace.map(({ y }) => y))).toBeGreaterThan(0.88)
  expect(Math.max(...trace.map(({ z }) => z))).toBeLessThan(0.59)
})

const worldShape = (fixture: PhysicsFixture, entity: Entity) => fixture.game.physics.world?.recordOf(entity)?.shape

it('lets an earlier Patrol detect a physical blocker when neither lean is possible', async () => {
  const fixture = await scheduledArena([
    patrol('Walker', [0, 0]), patrol('Neighbor', [1.9, 0]), walker('Crate', [1, 0], { type: 'StateMachine' }),
  ])
  const mover = find(fixture, 'Walker')
  defined(find(fixture, 'Neighbor').get(Driver)).active = false
  vi.spyOn(footing, 'moverFooting').mockReturnValue({ exhausted: false, supports: () => false })
  fixture.step(60)
  expect(mover.position.x).toBeLessThan(-0.5)
  expect(defined(mover.get(Patrol)).getAnimationFacing()).toBe('w')
})

/** Controlled traffic for the two checks of steering policy; the walker still moves through Rapier. */
async function practice() {
  const fixture = await scheduledArena([patrol('Walker', [0, 0])])
  const walker = find(fixture, 'Walker')
  defined(walker.get(Driver)).active = false
  fixture.step(1)
  return { fixture, walker, first: fixture.game.spawn('First'), second: fixture.game.spawn('Second') }
}

const EAST = { x: 3, z: 0 }
const sample = (entity: Entity, at: neighbors.MoverSample['at'], motion: { order: number; ask?: neighbors.MoverSample['ask'] }): neighbors.MoverSample =>
  ({ entity, at, order: motion.order, ask: motion.ask ?? { x: 0, z: 0 }, pace: motion.ask ?? { x: 0, z: 0 }, radius: 0.4, feet: 0.02, top: 1.82, player: false })

it('does not move the corridor sideways when a new blocker takes over mid-detour', async () => {
  const { fixture, walker, first, second } = await practice()
  let blocker = first
  const read = vi.spyOn(neighbors, 'nearbyMovers').mockImplementation(() => {
    const { x, y, z } = walker.position
    const self = sample(walker, { x, y, z }, { order: 0 })
    const other = sample(blocker, { x: x + 1, y, z: z - 0.2 }, { order: 1 })
    return { self, neighbors: [other], visits: 1, exhausted: false }
  })
  const nudge = () => {
    const ask = steering.avoidMover(walker, EAST, SIMULATION_STEP)
    bodyOf(walker).desiredVelocity = ask?.velocity ?? EAST
    fixture.step(1)
    return walker.position.z
  }
  const firstPass = Array.from({ length: 18 }, nudge)
  expect(Math.max(...firstPass)).toBeGreaterThan(0.35)
  blocker = second
  const secondPass = Array.from({ length: 25 }, nudge)
  expect(read).toHaveBeenCalledTimes(43)
  // Both radii (0.4 + 0.4), the 0.04 clearance and the 0.002 of passing room, measured from the original corridor.
  expect(Math.max(...secondPass)).toBeLessThanOrEqual(0.843)
})

it('tries the other side when new traffic occupies the preferred side of a yielding mover', async () => {
  const { fixture, walker, first, second } = await practice()
  const { x, y, z } = walker.position
  const self = sample(walker, { x, y, z }, { order: 2 })
  const oncoming = sample(first, { x: x + 1.5, y, z }, { order: 0, ask: { x: -3, z: 0 } })
  const approachingFromRight = sample(second, { x, y, z: z + 0.77 }, { order: 1 })
  vi.spyOn(neighbors, 'nearbyMovers')
    .mockReturnValueOnce({ self, neighbors: [oncoming], visits: 1, exhausted: false })
    .mockReturnValueOnce({ self, neighbors: [approachingFromRight, oncoming], visits: 2, exhausted: false })
  expect(steering.avoidMover(walker, EAST, SIMULATION_STEP)?.velocity.z).toBeGreaterThan(0)
  fixture.step(1)
  const revised = steering.avoidMover(walker, EAST, SIMULATION_STEP)
  expect(revised?.kind).toBe('lean')
  expect(revised?.velocity.z).toBeLessThan(0)
})
