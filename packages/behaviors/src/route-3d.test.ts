// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, RigidBody, type Game } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { buildNavigationGrid3d, lineIsClear, planRoute3d, Route3d, walkToward, type NavigationAgent3d, type NavigationGrid3d } from './index.js'
import { arena, box, planAcrossGap, planPastLowPlatform, planPastPlatform, prey, track, walker } from './test-route-3d.js'

// Issue #208: how a 3D Chaser or Patrol walks to its goal around the fixed level.

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} } } }))

const AGENT: NavigationAgent3d = { radius: 0.4, height: 1.8, feet: -0.9, stepHeight: 0.3, maxSlope: 45 }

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

it('treats a gap with a flush moving platform like an empty gap, but crosses a fixed bridge', async () => {
  const plan = await planAcrossGap('moving', false)

  expect(plan).toEqual(await planAcrossGap('none', false))
  expect(plan).toMatchObject({ kind: 'waypoints', reaches: false })
  if (plan.kind !== 'waypoints') return
  // The last cell on the near slab is centred at z = 3.75, short of its edge at z = 3.875.
  expect(plan.waypoints.at(-1)).toEqual({ x: 0.25, y: 3.75 })
  expect(await planAcrossGap('fixed', false)).toEqual({ kind: 'straight' })
})

it.each(['thin', 'wide'] as const)('routes a %s walker around a moving platform in its way on fixed ground', async (width) => {
  expect(await planPastPlatform(false, width)).toMatchObject({ kind: 'waypoints', reaches: true })
})

it('stops short of a goal on a platform in the first unsupported cell', async () => {
  expect(await planAcrossGap('moving', false, 4.25)).toEqual({
    kind: 'waypoints', reaches: false, waypoints: [{ x: 0.25, y: 3.75 }],
  })
})

it('does not take a shortcut into the goal cell just behind a thin platform', async () => {
  expect(await planPastPlatform(false, 'thin', 2.48)).toMatchObject({ kind: 'waypoints', reaches: false })
})

it('routes around a low platform when the walk over it does not clear a lintel', async () => {
  expect(await planPastLowPlatform('lintel')).toMatchObject({ kind: 'waypoints', reaches: true })
})

it('routes around a low platform sitting on a step with a combined rise too high to climb', async () => {
  expect(await planPastLowPlatform('step')).toMatchObject({ kind: 'waypoints', reaches: true })
})

describe('single-floor public routes against the pre-layer planner', () => {
  it.each([
    { z: 5, y: 0, reaches: true, waypoints: [[3.75, 1.25], [3.75, 2.75], [0.25, 5.25]], cells: '13,13 14,13 15,14 16,14 17,14 18,14 19,14 19,15 19,16 19,17 18,17 17,17 16,18 15,19 14,20 13,21 12,22' },
    { z: 10, y: 3, reaches: false, waypoints: [[3.75, 1.25], [3.75, 3.25], [-0.25, 8.25]], cells: '13,13 14,13 15,14 16,14 17,14 18,14 19,14 19,15 19,16 19,17 19,18 18,19 17,20 16,21 16,22 16,23 15,24 14,25 13,26 12,27 11,28' },
  ] as const)('keeps the exact path to z=$z', async ({ z, y, reaches, waypoints, cells }) => {
    const { game } = await arena([box('Wall', [0, 2], [6, 2, 0.2]), box('Tower', [0, 10], [2, 3, 2])])
    const grid = buildNavigationGrid3d(game, { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y, z } }, AGENT)
    const to = { x: 0, y: z }
    const walk = walkToward(grid, defined(grid.cellAt(ORIGIN)), { cell: grid.cellAt(to), point: to })

    expect(walk.cells.map((cell) => `${cell.column},${cell.row}`).join(' ')).toBe(cells)
    expect(planRoute3d(grid, ORIGIN, to)).toEqual({ kind: 'waypoints', reaches, waypoints: waypoints.map(([x, y]) => ({ x, y })) })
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

    // It may first walk straight into the gap while its first plan is made.
    const at = defined(seen[0])
    expect(seen.every(({ x, z }) => Math.hypot(x - at.x, z - at.z) < 1e-3)).toBe(true)
    // It remembers both failed approaches for a second: a handful of cells per search, not searches in all ninety steps.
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
    expect(route.follow(ghoul, goal)).toMatchObject({ way: { x: 0, z: 1 }, pending: true })
    const way = defined(route.next(ghoul, goal))

    expect(way.x).toBeCloseTo(0, 6)
    expect(way.z).toBeCloseTo(1, 6)
  })

  it('discards old partial waypoints after a reset but does not retry the failed goal', async () => {
    const fixture = await arena([
      walker('Ghoul', [0, 0], { type: 'Chaser' }), box('Tower', [0, 4], [2, 3, 2]),
    ])
    const ghoul = defined(fixture.game.find('Ghoul'))
    const route = new Route3d()
    const goal = { x: 0, y: 3.9, z: 4 }
    expect(route.next(ghoul, goal)).not.toBeNull()
    route.reset()
    ghoul.position.set(-2, 0.9, 0)
    const cast = vi.spyOn(fixture.game.query, 'cast')
    expect(route.next(ghoul, goal)).toBeNull()
    expect(cast).not.toHaveBeenCalled()
    cast.mockRestore()
  })
})
