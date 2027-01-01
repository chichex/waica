// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { worldOf } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { buildNavigationGrid3d, navigationAgentOf } from './navigation-grid-3d.js'
import { walkToward } from './pathfinding.js'
import { planRoute3d } from './route-3d.js'
import { box, Driver, prey, recordSearches, scheduledArena, track, walker } from './test-route-3d.js'

use3dTestEnvironment()
afterEach(() => vi.restoreAllMocks())

it.each([false, true])('pins the walking route and work around a wall (multiFloor: %s)', async (multiFloor) => {
  const { game, step } = await scheduledArena([walker('Ghoul', [0.25, -2.25], { type: 'Chaser' }), box('Wall', [0, 0], [3, 2, 0.2])])
  defined(game.find('Ghoul')?.get(Driver)).active = false
  step(1)
  const world = worldOf(game)
  const casts = vi.spyOn(game.query, 'cast')
  const columns = vi.spyOn(world.raw, 'collidersWithAabbIntersectingAabb')
  const agent = defined(navigationAgentOf(defined(game.find('Ghoul'))))
  const from = { x: 0.25, y: -2.25, feet: 0 }
  const to = { x: 0.25, y: 2.25, feet: 0 }
  const makeGrid = () => buildNavigationGrid3d(game, { from: { x: from.x, y: 0, z: from.y }, to: { x: to.x, y: 0, z: to.y }, multiFloor }, agent)
  const grid = makeGrid()
  const steps = vi.spyOn(grid, 'canStep')
  const route = planRoute3d(grid, from, to)
  const expanded = new Set(steps.mock.calls.map(([cell]) => `${cell.column},${cell.row},${cell.layer ?? 0}`)).size
  const queries = [casts.mock.calls.length, columns.mock.calls.length]
  const walkGrid = makeGrid()
  const start = defined(walkGrid.cellAt(from))
  const walk = walkToward(walkGrid, start, { cell: walkGrid.cellAt(to), point: to })
  let previous = start
  const cost = walk.cells.reduce((sum, cell) => {
    const edge = Math.hypot(previous.column - cell.column, previous.row - cell.row)
    previous = cell
    return sum + edge
  }, 0)
  const points = route.kind === 'waypoints' && route.waypoints.map(({ x, y, feet }) => [x, y, feet === undefined ? null : Math.round(feet * 1000)])
  const feet = multiFloor ? 0 : null
  expect(route).toMatchObject({ kind: 'waypoints', reaches: true })
  expect(points).toEqual([[2.25, multiFloor ? -0.25 : -0.75, feet], [2.25, 0.75, feet], [0.25, 2.25, feet]])
  // Same fixture and requests measured on base d3bf76fc29f2, before changing the planner.
  expect({ cost, expanded, queries }).toEqual({ cost: 13.485281374238571, expanded: 47, queries: multiFloor ? [0, 147] : [188, 0] })
})

it('ignores drop and jump limits with multiFloor off, including movement and search cadence', async () => {
  installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} } } })
  const run = async (limits: Record<string, number>) => {
    const fixture = await scheduledArena([
      walker('Ghoul', [0.25, -2.25], { type: 'Chaser', props: { ...limits } }),
      box('Wall', [0, 0], [3, 2, 0.2]), prey([0.25, 2.25]),
    ])
    const log = recordSearches()
    const positions = track(fixture, 'Ghoul', 120)
    log.stop()
    return { positions, searches: log.searches }
  }
  const baseline = await run({})
  expect(baseline.searches.length).toBeGreaterThan(0)
  expect(await run({ dropHeight: 5, jumpHeight: 3, jumpDistance: 5 })).toEqual(baseline)
})
