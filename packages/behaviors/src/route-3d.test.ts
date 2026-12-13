// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Component, installArchetype, RigidBody, StateMachine, type Game, type SceneComponentJson, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { Chaser } from './chaser.js'
import { buildNavigationGrid3d, type NavigationAgent3d, type NavigationGrid3d } from './navigation-grid-3d.js'
import { Patrol } from './patrol.js'
import { lineIsClear, planRoute3d, Route3d } from './route-3d.js'

// Issue #208: how a 3D Chaser or Patrol walks to its goal around the fixed level.

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} } } }))

/** Steps the entity's Patrol or Chaser every Simulation Step, as their roles' states do. */
class Driver extends Component {
  static override componentName = 'Driver'
  override onUpdate(dt: number): void {
    this.entity.get(Patrol)?.step(dt)
    this.entity.get(Chaser)?.step(dt)
  }
}

const AGENT: NavigationAgent3d = { radius: 0.4, height: 1.8, feet: -0.9, stepHeight: 0.3, maxSlope: 45 }

/** A fixed box of `size` standing on the floor at x, z. */
function box(name: string, [x, z]: [number, number], size: [number, number, number]): SceneEntityJson {
  return { name, position: [x, size[1] / 2, z], components: [{ type: 'Collider', props: { size } }] }
}

function walker(name: string, at: [number, number], driver: SceneComponentJson): SceneEntityJson {
  return {
    name,
    position: [at[0], 0.9, at[1]],
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
      driver,
      { type: 'Driver' },
    ],
  }
}

/** A player by role, which is how Chaser finds its prey; standing at `y`. */
const prey = (at: [number, number], y = 0.9): SceneEntityJson => ({
  name: 'Player',
  position: [at[0], y, at[1]],
  components: [{ type: 'StateMachine', props: { role: 'player', states: { idle: {} } } }],
})

async function arena(entities: SceneEntityJson[]): Promise<PhysicsFixture> {
  const fixture = await physicsFixture([FLOOR, ...entities], { components: { Patrol, Chaser, Driver, StateMachine } })
  fixture.step(1)
  return fixture
}

/** The x and z of `name` after each of `frames` steps. */
function track(fixture: PhysicsFixture, name: string, frames: number): Array<{ x: number; z: number }> {
  const entity = defined(fixture.game.find(name))
  const seen: Array<{ x: number; z: number }> = []
  for (let frame = 0; frame < frames; frame += 1) {
    fixture.step(1)
    seen.push({ x: entity.position.x, z: entity.position.z })
  }
  return seen
}

/** A grid over the level from feet at the origin to `to`. */
const gridOf = (game: Game, to: [number, number]): NavigationGrid3d =>
  buildNavigationGrid3d(game, { from: { x: 0, y: 0, z: 0 }, to: { x: to[0], y: 0, z: to[1] } }, AGENT)

const ORIGIN = { x: 0, y: 0, feet: 0 }

describe('lineIsClear (issue #208)', () => {
  it('sees across open floor, and not through a wall', async () => {
    const { game } = await arena([box('Wall', [0, 2], [6, 2, 0.2])])
    const grid = gridOf(game, [0, 5])

    expect(lineIsClear(grid, ORIGIN, { x: 3.5, y: 0.5 })).toBe(true)
    expect(lineIsClear(grid, ORIGIN, { x: 0, y: 5 })).toBe(false)
    // Past the wall's end at x 3, with room for the body.
    expect(lineIsClear(grid, ORIGIN, { x: 6, y: 2.5 })).toBe(true)
  })

  it('reaches a goal hugging a wall, in a cell the mover’s own body cannot stand in', async () => {
    const { game } = await arena([box('Wall', [0, 2], [6, 2, 0.2])])
    const grid = gridOf(game, [0, 5])

    // A slimmer target 0.3 from the wall's face at z 1.9: the 0.4 mover's body would reach into the wall there.
    expect(grid.isWalkable(defined(grid.cellAt({ x: 0.1, y: 1.6 })))).toBe(false)
    expect(lineIsClear(grid, ORIGIN, { x: 0.1, y: 1.6 })).toBe(true)
  })

  it('does not walk up a ledge taller than a step, even from the cell beside it', async () => {
    const { game } = await arena([box('Ledge', [0, 2.5], [4, 0.45, 3])])
    const grid = gridOf(game, [0, 2.5])

    // The ledge's south face is at z 1: a body touching it stands at z 0.6.
    expect(lineIsClear(grid, { x: 0.1, y: 0.6, feet: 0 }, { x: 0.1, y: 2.5 })).toBe(false)
    expect(lineIsClear(grid, { x: 0.1, y: 2, feet: 0.45 }, { x: 0.1, y: 3 })).toBe(true)
  })
})

describe('planRoute3d (issue #208)', () => {
  it('walks straight across open floor', async () => {
    const { game } = await arena([])

    expect(planRoute3d(gridOf(game, [3, 4]), ORIGIN, { x: 3, y: 4 })).toEqual({ kind: 'straight' })
  })

  it('turns around the end of a wall, keeping only the corners, and ends at the goal', async () => {
    const { game } = await arena([box('Wall', [0, 2], [6, 2, 0.2])])

    const plan = planRoute3d(gridOf(game, [0, 5]), ORIGIN, { x: 0, y: 5 })

    expect(plan.kind).toBe('waypoints')
    if (plan.kind !== 'waypoints') return
    expect(plan.reaches).toBe(true)
    expect(plan.waypoints.length).toBeLessThanOrEqual(4)
    expect(plan.waypoints.some(({ x }) => Math.abs(x) > 3 + 0.4)).toBe(true)
    expect(defined(plan.waypoints.at(-1))).toEqual({ x: 0.25, y: 5.25 })
  })

  it('gets as near as it can to a goal out of reach', async () => {
    const { game } = await arena([box('Tower', [0, 4], [2, 3, 2])])

    const plan = planRoute3d(gridOf(game, [0, 4]), ORIGIN, { x: 0, y: 4 })

    expect(plan.kind).toBe('waypoints')
    if (plan.kind !== 'waypoints') return
    expect(plan.reaches).toBe(false)
    // The tower's south face is at z 3, and the body is 0.4 wide: the nearest cell stands just short of it.
    const last = defined(plan.waypoints.at(-1))
    expect(last.y).toBeGreaterThan(2)
    expect(last.y).toBeLessThan(3 - 0.4)
  })
})

describe('a Chaser on its Route (issue #208)', () => {
  it('stands at the nearest point it can reach when the player is out of reach', async () => {
    const fixture = await arena([walker('Ghoul', [0, 0], { type: 'Chaser', props: { range: 10, speed: 4 } }), box('Tower', [0, 5], [2, 3, 2]), prey([0, 5], 3.9)])

    const seen = track(fixture, 'Ghoul', 150)

    // The tower's south face is at z 4: the nearest cell whose body clears it is centred on z 3.25, and it stops within 0.3 of it.
    const end = defined(seen.at(-1))
    expect(end.z).toBeGreaterThan(3.25 - 0.3 - 0.05)
    expect(end.z).toBeLessThan(4 - 0.4 + 0.02)
    expect(defined(fixture.game.find('Ghoul')?.get(RigidBody)).desiredVelocity).toEqual({ x: 0, z: 0 })
  })

  it('replays exactly: the same chase around a wall walks the same steps', async () => {
    const run = async (): Promise<Array<{ x: number; z: number }>> =>
      track(await arena([walker('Ghoul', [0, 0], { type: 'Chaser', props: { range: 10, speed: 4 } }), prey([0.6, 5]), box('Wall', [0, 2], [6, 2, 0.2])]), 'Ghoul', 120)

    expect(await run()).toEqual(await run())
  })

  it('follows the player as it moves, planning again once it has moved a unit', async () => {
    const fixture = await arena([walker('Ghoul', [0, 0], { type: 'Chaser', props: { range: 12, speed: 4 } }), prey([0, 5]), box('Wall', [0, 2], [6, 2, 0.2])])
    track(fixture, 'Ghoul', 30)

    defined(fixture.game.find('Player')).position.set(-5, 0.9, 5)
    const end = defined(track(fixture, 'Ghoul', 150).at(-1))

    expect(Math.hypot(end.x + 5, end.z - 5)).toBeLessThan(1)
  })
})

describe('a Chaser heads for the player’s feet (issue #208)', () => {
  it('walks up to a player hugging a wall taller than its body: it reads the player’s feet, not its centre', async () => {
    // A centred capsule stands half its height above its feet. Read as feet, that lifts the probe over the 2.2 wall, whose top becomes a cell nobody reaches.
    const player = prey([0.1, 1.7])
    const fixture = await arena([
      walker('Ghoul', [0.1, 0], { type: 'Chaser', props: { range: 10, speed: 4 } }),
      box('Wall', [0, 2], [6, 2.2, 0.2]),
      { ...player, components: [...(player.components ?? []), { type: 'Collider', props: { shape: 'capsule', radius: 0.1, height: 1.8 } }, { type: 'RigidBody', props: { type: 'kinematic' } }] },
    ])

    const end = defined(track(fixture, 'Ghoul', 90).at(-1))

    // Body against body at z 1.7 - 0.1 - 0.4; the nearest cell short of the wall would have stopped it near z 1.
    expect(end.z).toBeGreaterThan(1.1)
  })
})

describe('a Patrol on its Route (issue #208)', () => {
  it('walks around a column on its rail to the rail’s end', async () => {
    const fixture = await arena([walker('Rat', [0, 0], { type: 'Patrol', props: { axis: 'horizontal', distance: 3, speed: 4 } }), box('Column', [1.5, 0], [1, 2, 1])])

    const seen = track(fixture, 'Rat', 120)

    expect(Math.max(...seen.map(({ x }) => x))).toBeGreaterThan(3 - 0.15)
    expect(Math.max(...seen.map(({ z }) => Math.abs(z)))).toBeGreaterThan(0.5 + 0.4)
  })

  it('turns around as near as it gets to an end it cannot reach', async () => {
    // A box closes the rail past x 1.5; the far end is open.
    const fixture = await arena([walker('Rat', [0, 0], { type: 'Patrol', props: { axis: 'horizontal', distance: 3, speed: 4 } }), box('Block', [3, 0], [3, 2, 20])])

    const xs = track(fixture, 'Rat', 150).map(({ x }) => x)

    expect(Math.max(...xs)).toBeLessThan(1.5 - 0.4 + 0.02)
    expect(Math.min(...xs)).toBeLessThan(-3 + 0.15)
  })

  it('walks back to its rail when something moved it off', async () => {
    const fixture = await arena([walker('Rat', [0, 0], { type: 'Patrol', props: { axis: 'vertical', distance: 2, speed: 4 } }), box('Column', [2, 1], [1, 2, 1])])
    track(fixture, 'Rat', 10)

    defined(fixture.game.find('Rat')).position.set(4, 0.9, 2)
    const seen = track(fixture, 'Rat', 180)

    const late = seen.slice(-60)
    expect(late.every(({ x }) => Math.abs(x) < 0.05)).toBe(true)
    expect(Math.max(...late.map(({ z }) => z)) - Math.min(...late.map(({ z }) => z))).toBeGreaterThan(1)
  })

  it('stands when neither end leaves it anywhere to walk', async () => {
    // Walls 0.45 from the cell centred on (0.25, 0.25) on every side: the only cell its 0.4 body fits in.
    const fixture = await arena([
      walker('Rat', [0.25, 0.25], { type: 'Patrol', props: { axis: 'horizontal', distance: 3, speed: 4 } }),
      box('East', [0.8, 0.25], [0.2, 2, 2]),
      box('West', [-0.3, 0.25], [0.2, 2, 2]),
      box('North', [0.25, -0.3], [2, 2, 0.2]),
      box('South', [0.25, 0.8], [2, 2, 0.2]),
    ])
    const cast = vi.spyOn(fixture.game.query, 'cast')

    const seen = track(fixture, 'Rat', 90)

    expect(seen.every(({ x, z }) => Math.abs(x - 0.25) < 1e-3 && Math.abs(z - 0.25) < 1e-3)).toBe(true)
    // It plans both ends once, then rests a second before asking again: two plans of a handful of cells, not ninety.
    expect(cast.mock.calls.length).toBeLessThan(200)
  })
})

describe('a fast Patrol on its Route (issue #208)', () => {
  it('turns at an end its stride would step over and back: a step longer than the arrival band', async () => {
    // At speed 15 a step is 0.25. Twelve steps leave it 0.14 short of the east end, more than half a step; one more carries it
    // 0.11 past, outside ROUTE_ARRIVAL (0.1), where a Route without the half-stride band would step it back, and back again.
    // Not exactly half a step short: whether that has arrived would turn on rounding (issue #336 moved it by 1e-5).
    const fixture = await arena([walker('Rat', [0, 0], { type: 'Patrol', props: { axis: 'horizontal', distance: 3.14, speed: 15 } })])

    const xs = track(fixture, 'Rat', 120).map(({ x }) => x)

    expect(Math.max(...xs)).toBeGreaterThan(3)
    expect(Math.min(...xs)).toBeLessThan(-3)
  })
})

describe('Route3d (issue #208)', () => {
  it('plans afresh when its mover comes back to it after steps away (a hurt, a strike, a chase)', async () => {
    const fixture = await arena([
      { name: 'Ghoul', position: [0, 0.9, 0], components: [{ type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } }, { type: 'RigidBody', props: { type: 'kinematic' } }] },
      box('Wall', [0, 2], [6, 2, 0.2]),
    ])
    const ghoul = defined(fixture.game.find('Ghoul'))
    const route = new Route3d()
    const goal = { x: 0, y: 0, z: 5 }
    // Around the wall's end, sideways first.
    expect(Math.abs(defined(route.next(ghoul, goal)).x)).toBeGreaterThan(0.5)

    // Five steps away from its Route, and pushed past the wall meanwhile.
    fixture.step(5)
    ghoul.position.set(0, 0.9, 3)
    const way = defined(route.next(ghoul, goal))

    expect(way.x).toBeCloseTo(0, 6)
    expect(way.z).toBeCloseTo(1, 6)
  })
})
