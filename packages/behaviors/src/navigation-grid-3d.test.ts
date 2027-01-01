// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { THREE, type Game, type SceneEntityJson } from '@waica/engine'
import { table } from '../../engine/src/physics-3d/test-compound-collider.js'
import { boxFile, boxMesh, modelled, modelledFixture, ShapedModels, solidOf } from '../../engine/src/physics-3d/test-model-collider.js'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { FLOOR, physicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import type { GridCell } from './navigation-grid.js'
import { findPath } from './pathfinding.js'
import { planRoute3d } from './route-3d.js'
import { buildNavigationGrid3d, feetOf, NAVIGATION_CELL_3D, navigationAgentOf, type NavigationAgent3d, type NavigationGrid3d } from './navigation-grid-3d.js'

// Issue #208: the 3D Navigation Grid, sampled from the fixed level.

use3dTestEnvironment()

/** A body like the tests' walkers: a 0.4 capsule 1.8 tall whose feet are at y 0. */
const AGENT: NavigationAgent3d = { radius: 0.4, height: 1.8, feet: -0.9, stepHeight: 0.3, maxSlope: 45 }

/** A fixed box of `size` whose bottom stands on `y` at x, z. */
function box(name: string, [x, y, z]: [number, number, number], size: [number, number, number]): SceneEntityJson {
  return { name, position: [x, y + size[1] / 2, z], components: [{ type: 'Collider', props: { size } }] }
}

/** The box turned by `degrees` about x: a ramp rising toward +z for a negative turn. */
const tilted = (entity: SceneEntityJson, degrees: number): SceneEntityJson => ({ ...entity, rotation: [degrees, 0, 0] })

async function level(entities: SceneEntityJson[]): Promise<Game> {
  const fixture = await physicsFixture([FLOOR, ...entities])
  fixture.step(1)
  return fixture.game
}

/** A grid around the origin, from feet at y 0 to (0, 0, 5). */
const gridOf = (game: Game, multiFloor = false): NavigationGrid3d => buildNavigationGrid3d(game, { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 5 }, multiFloor }, AGENT)

/** The cell around a point on xz. */
const at = (grid: NavigationGrid3d, x: number, z: number): GridCell => defined(grid.cellAt({ x, y: z }))

describe('navigationAgentOf (issue #208)', () => {
  it('reads the footprint, height and feet off a capsule standing on its position, and the step and slope off its body', async () => {
    const fixture = await physicsFixture([
      {
        name: 'Knight',
        position: [0, 0, 0],
        scale: [2, 1, 1],
        components: [
          { type: 'Collider', props: { shape: 'capsule', radius: 0.5, height: 2.2, offset: [0, 1.1, 0] } },
          { type: 'RigidBody', props: { type: 'kinematic', stepHeight: 0.4, maxSlope: 30 } },
        ],
      },
    ])

    expect(navigationAgentOf(defined(fixture.game.find('Knight')))).toEqual({ radius: 1, height: 2.2, feet: 0, stepHeight: 0.4, maxSlope: 30 })
  })

  it('has no agent for an entity without a solid Collider and a RigidBody', async () => {
    const fixture = await physicsFixture([
      { name: 'Wall', components: [{ type: 'Collider' }] },
      { name: 'Ghost', components: [{ type: 'Collider', props: { sensor: true } }, { type: 'RigidBody', props: { type: 'kinematic' } }] },
    ])

    expect(navigationAgentOf(defined(fixture.game.find('Wall')))).toBeNull()
    expect(navigationAgentOf(defined(fixture.game.find('Ghost')))).toBeNull()
  })

  it('puts the feet at the bottom of a solid Collider, and at the position without one', async () => {
    const fixture = await physicsFixture([
      { name: 'Centred', position: [1, 0.9, 2], components: [{ type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } }] },
      { name: 'Standing', position: [1, 0, 2], components: [{ type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, offset: [0, 0.9, 0] } }] },
      { name: 'Marker', position: [1, 0.9, 2] },
    ])
    const feet = (name: string): number => feetOf(defined(fixture.game.find(name))).y

    expect(feet('Centred')).toBeCloseTo(0, 9)
    expect(feet('Standing')).toBeCloseTo(0, 9)
    expect(feet('Marker')).toBe(0.9)
  })
})

describe('buildNavigationGrid3d: the lattice, walls and steps (issue #208)', () => {
  it('lays half-unit cells on the world lattice around both ends, plus the margin', async () => {
    const grid = gridOf(await level([]))

    expect(grid.spec.cellSize).toBe(NAVIGATION_CELL_3D)
    expect(grid.cellCenter(at(grid, 0.1, 0.1))).toEqual({ x: 0.25, y: 0.25 })
    expect(grid.cellCenter(at(grid, -0.1, 4.9))).toEqual({ x: -0.25, y: 4.75 })
    expect(grid.cellAt({ x: -6.1, y: 0 })).toBeNull()
    expect(grid.cellAt({ x: 0, y: 11.6 })).toBeNull()
  })

  it('stands on the floor and keeps the body clear of a wall: the cells within its radius are not walkable', async () => {
    const grid = gridOf(await level([box('Wall', [0, 0, 2], [6, 2, 0.2])]))

    expect(grid.groundOf(at(grid, 0.1, 0.1))).toBeCloseTo(0, 3)
    expect(grid.isWalkable(at(grid, 0.1, 1.2))).toBe(true)
    // z 1.9 to 2.1, and a 0.4 body: the cells reaching into z 1.5 to 2.5 are not walkable.
    expect(grid.isWalkable(at(grid, 0.1, 1.7))).toBe(false)
    expect(grid.isWalkable(at(grid, 0.1, 2.2))).toBe(false)
    expect(grid.isWalkable(at(grid, 0.1, 2.7))).toBe(true)
    // Past the wall's end at x 3.
    expect(grid.isWalkable(at(grid, 3.6, 2))).toBe(true)
  })

  it('steps onto a ledge within the step height and not onto a taller one', async () => {
    // Both span z -3.1 to -1.1; the step is 0.25 high, the ledge 0.45, over a 0.3 step height.
    const grid = gridOf(await level([box('Step', [-2, 0, -2.1], [2, 0.25, 2]), box('Ledge', [2, 0, -2.1], [2, 0.45, 2])]))
    const onStep = at(grid, -2.25, -2.25)
    const onLedge = at(grid, 2.25, -2.25)

    expect(grid.groundOf(onStep)).toBeCloseTo(0.25, 3)
    expect(grid.canStep(at(grid, -2.25, -0.75), at(grid, -2.25, -1.25))).toBe(true)
    expect(findPath(grid, at(grid, -2.25, 0.25), onStep)).not.toBeNull()
    expect(grid.groundOf(onLedge)).toBeCloseTo(0.45, 3)
    // The body standing beside the ledge would reach into it: those cells are not walkable, and nothing else leads up.
    expect(grid.isWalkable(at(grid, 2.25, -0.75))).toBe(false)
    expect(findPath(grid, at(grid, 2.25, 0.25), onLedge)).toBeNull()
    expect(grid.supports(onStep, 0)).toBe(true)
    expect(grid.supports(onLedge, 0)).toBe(false)
  })

})

describe('navigationAgentOf and feetOf on the shapes that are not a box (issue #466)', () => {
  const rigid = { type: 'RigidBody', props: { type: 'kinematic' } }

  it('measure a cylinder as a capsule, and a hull by the box around its Model, wherever its origin is', async () => {
    const models = new ShapedModels({ '/body.glb': () => [boxMesh([1, 2, 0.6], [3, 1.5, 0])] })
    const fixture = await modelledFixture(
      [
        { ...solidOf('cylinder', { name: 'Barrel', position: [0, 0, 0], size: [1, 2, 1], extra: [rigid] }), scale: [2, 3, 1] },
        { ...modelled('Hull', '/body.glb', { shape: 'hull', offset: [0, 0.25, 0], extra: [rigid] }), scale: [2, 2, 2] },
      ],
      { models },
    )
    const [barrel, hull] = ['Barrel', 'Hull'].map((name) => defined(fixture.game.find(name)))

    expect(navigationAgentOf(defined(barrel))).toMatchObject({ radius: 1, height: 6, feet: -3 })
    expect(navigationAgentOf(defined(hull))).toMatchObject({ radius: 1, height: 4, feet: 1.5 })
    expect(feetOf(defined(hull)).y).toBeCloseTo(1.5, 6)
  })

  it('have nothing to measure while the file loads: no agent, and the feet at the position', async () => {
    const models = new ShapedModels()
    models.hold(boxFile([1, 1, 1]))
    const fixture = await modelledFixture([modelled('Hull', boxFile([1, 1, 1]), { shape: 'hull', position: [0, 4, 0], extra: [rigid] })], { models, settle: false })
    const hull = defined(fixture.game.find('Hull'))

    expect(navigationAgentOf(hull)).toBeNull()
    expect(feetOf(hull)).toEqual({ x: 0, y: 4, z: 0 })
  })
})

describe('navigationAgentOf and feetOf on a mirrored body and on one of several shapes (issue #472)', () => {
  it.each(['mesh', 'hull'] as const)('put the feet of a %s with a negative scale.y where the engine puts its bottom', async (shape) => {
    // Two tall from y = 0.5 up in its file, so upside down it hangs from under its entity.
    const models = new ShapedModels({ '/body.glb': () => [boxMesh([1, 2, 1], [0, 1.5, 0])] })
    const body = { ...modelled('Body', '/body.glb', { shape, position: [0, 9, 0], offset: [0, 0.25, 0] }), scale: [1, -2, 1] as [number, number, number] }
    const { game } = await modelledFixture([body], { models })
    const bottom = defined(game.query.ray({ x: 0.2, y: 0, z: 0.1 }, { x: 0, y: 1, z: 0 }, 20) ?? undefined).distance

    expect(bottom).toBeCloseTo(9 - 2 * (2.5 + 0.25), 4)
    expect(feetOf(defined(game.find('Body'))).y).toBeCloseTo(bottom, 4)
  })

  it('read the Collider’s own shape alone, as the body walks with it alone', async () => {
    const shapes = [{ size: [1, 1, 3], offset: [2, 0, 0] }, { size: [0.4, 0.4, 0.4], offset: [0, -1.2, 0] }]
    const walker = (name: string, extra = {}): SceneEntityJson => ({
      name,
      position: [0, 2, 0],
      components: [{ type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, ...extra } }, { type: 'RigidBody', props: { type: 'kinematic' } }],
    })
    const { game } = await physicsFixture([walker('Alone'), walker('Laden', { shapes })])
    const [alone, laden] = [defined(game.find('Alone')), defined(game.find('Laden'))]

    expect(navigationAgentOf(laden)).toEqual(AGENT)
    expect(navigationAgentOf(alone)).toEqual(AGENT)
    expect(feetOf(laden)).toEqual(feetOf(alone))
  })
})

describe('buildNavigationGrid3d over a table that is one entity (issue #472)', () => {
  it('goes under its top, whose underside clears the body, and around its legs', async () => {
    // Its legs, 0.2 wide, stand 1.9 from its centre on x and z.
    const under = gridOf(await level([table('Table', { position: [0, 0, 2.5], width: 4, height: 2.4 })]))

    expect(under.groundOf(at(under, 0.1, 2.6))).toBeCloseTo(0, 3)
    // Straight ahead, cell by cell.
    expect(findPath(under, at(under, 0.1, 0.1), at(under, 0.1, 4.9))).toHaveLength(9)
    for (const [x, z] of [[-1.9, 0.6], [1.9, 0.6], [-1.9, 4.4], [1.9, 4.4]] as const) expect(under.isWalkable(at(under, x, z))).toBe(false)
  })

  it('does the same with several floors turned on (issue #521)', async () => {
    const under = gridOf(await level([table('Table', { position: [0, 0, 2.5], width: 4, height: 2.4 })]), true)

    expect(under.groundOf(at(under, 0.1, 2.6))).toBeCloseTo(0, 3)
    expect(findPath(under, at(under, 0.1, 0.1), at(under, 0.1, 4.9))).toHaveLength(9)
    for (const [x, z] of [[-1.9, 0.6], [1.9, 0.6], [-1.9, 4.4], [1.9, 4.4]] as const) expect(under.supports(at(under, x, z), 0)).toBe(false)
  })

  it('does not go under a lower one', async () => {
    const low = gridOf(await level([table('Table', { position: [0, 0, 2.5], width: 4, height: 1.4 })]))

    expect(low.supports(at(low, 0.1, 2.6), 0)).toBe(false)
  })
})

describe('buildNavigationGrid3d over the shapes that are not a box (issue #466)', () => {
  /** The route from the origin to (0, 0, 5) over a level. */
  const route = (game: Game): GridCell[] => {
    const grid = gridOf(game)
    return defined(findPath(grid, at(grid, 0.1, 0.1), at(grid, 0.1, 4.9)) ?? undefined, 'a route')
  }

  it('plans the same route over a level of a single mesh as over its boxes', async () => {
    // Off the lattice of cells: whether a cell reaches a face that lies right on its edge is a matter of rounding.
    const walls = [box('Wall', [1.1, 0, 2.1], [8, 2, 0.5]), box('Step', [-4.1, 0, 0.1], [2, 0.2, 2])]
    const models = new ShapedModels({ '/level.glb': () => [boxMesh([40, 1, 40], [0, -0.5, 0]), boxMesh([8, 2, 0.5], [1.1, 1, 2.1]), boxMesh([2, 0.2, 2], [-4.1, 0.1, 0.1])] })
    const fixture = await modelledFixture([modelled('Level', '/level.glb', { shape: 'mesh' })], { models })
    fixture.step(1)

    const asBoxes = route(await level(walls))

    expect(route(fixture.game)).toEqual(asBoxes)
    // Straight ahead they are 10 cells: it went round the wall's end.
    expect(asBoxes.length).toBeGreaterThan(12)
  })

  it.each(['cylinder', 'hull'] as const)('goes round a %s in the way', async (shape) => {
    const fixture = await modelledFixture([FLOOR, solidOf(shape, { name: 'Pillar', position: [0, 1, 2.5], size: [2, 2, 2] })])
    fixture.step(1)
    const grid = gridOf(fixture.game)

    expect(grid.isWalkable(at(grid, 0.1, 2.6))).toBe(false)
    for (const cell of route(fixture.game)) {
      const { x, y: z } = defined(grid.cellCenter(cell) ?? undefined)
      expect(Math.hypot(x, z - 2.5)).toBeGreaterThan(1)
    }
  })
})

describe('buildNavigationGrid3d: slopes and overhangs (issue #208)', () => {
  it('stands on a ramp within the slope limit, climbing it cell by cell, and not on a steeper one', async () => {
    const grid = gridOf(
      await level([tilted(box('Ramp', [-2, -1, 3], [2, 2, 4]), -30), tilted(box('Cliff', [2, -1, 3], [2, 2, 4]), -60)]),
    )
    // Both rise toward +z from the floor at z 1 (30°) and 1.85 (60°).
    const low = at(grid, -2.25, 2.25)
    const high = at(grid, -2.25, 2.75)

    expect(grid.isWalkable(low)).toBe(true)
    expect(defined(grid.groundOf(high))).toBeGreaterThan(defined(grid.groundOf(low)) + 0.2)
    expect(grid.canStep(low, high)).toBe(true)
    expect(grid.isWalkable(at(grid, 2.25, 2.25))).toBe(false)
  })

  it('stands a wide body on a ramp it climbs: the ramp rising under its footprint is not in its way', async () => {
    const game = await level([tilted(box('Ramp', [0, -1, 3], [4, 2, 4]), -35)])
    const wide = buildNavigationGrid3d(game, { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 5 } }, { ...AGENT, radius: 0.75 })
    // Mid-ramp, the uphill edge of a 0.75 footprint stands 0.35 above the cell's own highest point: more than a step.
    const low = at(wide, 0.25, 2.25)
    const high = at(wide, 0.25, 2.75)

    expect(wide.isWalkable(low)).toBe(true)
    expect(wide.isWalkable(high)).toBe(true)
    expect(wide.canStep(low, high)).toBe(true)
  })

  it('walks under a beam above the body, and not under a lower one', async () => {
    const grid = gridOf(await level([box('High beam', [-2, 2, 2], [2, 0.2, 2]), box('Low beam', [2, 1.2, 2], [2, 0.2, 2])]))

    expect(grid.groundOf(at(grid, -2.25, 2.25))).toBeCloseTo(0, 3)
    // The low beam is a ledge nobody steps onto from the floor.
    expect(grid.supports(at(grid, 2.25, 2.25), 0)).toBe(false)
  })

})

describe('floor nodes in a column (issue #521)', () => {
  it('keeps the four lowest supports that fit, even if both ends are on a higher floor', async () => {
    const decks = [1.1, 2.5, 5, 7.5, 10, 12.5].map((y) => box(`Deck ${y}`, [0, y - 0.15, 0], [4, 0.15, 4]))
    const sensor: SceneEntityJson = { name: 'Sensor', position: [0, 3.2, 0], components: [{ type: 'Collider', props: { sensor: true, size: [4, 1, 4] } }] }
    const grid = buildNavigationGrid3d(await level([...decks, sensor]), { from: { x: 0, y: 12.5, z: 0 }, to: { x: 0.5, y: 12.5, z: 0 }, multiFloor: true }, AGENT)
    const column = at(grid, 0.25, 0.25)
    const floors = defined(grid.levelsAt?.(column)).map((cell) => Math.round(10 * (grid.groundOf(cell) ?? -1)) / 10)

    // Neither the ground nor the first deck has enough headroom. The sensor does not consume a place or block clearance.
    expect(floors).toEqual([2.5, 5, 7.5, 10])
  })

  it('does not spend the floor limit on nearby contacts of one support', async () => {
    const treads = Array.from({ length: 5 }, (_, i) => box(`Tread ${i}`, [0.242 + i * 0.004, 0, 2.75], [0.004, (i + 1) * 0.05, 1]))
    const bridge = box('Bridge', [0, 2.4, 2.75], [4, 0.2, 4])
    const grid = gridOf(await level([...treads, bridge]), true)
    const floors = defined(grid.levelsAt?.(at(grid, 0.25, 2.75))).map((cell) => grid.groundOf(cell))

    expect(floors).toEqual([expect.closeTo(0.25, 3), expect.closeTo(2.6, 3)])
  })

  it('does not offer a floor node on buried ground', async () => {
    const plinth = box('Plinth', [0, 0, 2.5], [4, 2, 4])
    const deck = box('Deck', [0, 2.05, 2.5], [4, 0.2, 4])
    const grid = gridOf(await level([plinth, deck]), true)
    const floors = defined(grid.levelsAt?.(at(grid, 0.25, 2.75))).map((cell) => grid.groundOf(cell))

    expect(floors).toEqual([expect.closeTo(2.25, 3)])
  })

  it('retains the floor deep below a thick fixed shape, even when the old sweep starts inside the shape', async () => {
    const grid = gridOf(await level([box('Thick deck', [0, 2, 2.5], [4, 8, 4])]), true)
    const floors = defined(grid.levelsAt?.(at(grid, 0.25, 2.75))).map((cell) => grid.groundOf(cell))

    expect(floors).toEqual([expect.closeTo(0, 3), expect.closeTo(10, 3)])
  })
})

it('returns progress within the terrain budget when a failed search spans a dense mesh', async () => {
  const models = new ShapedModels({ '/dense.glb': () => [new THREE.Mesh(new THREE.BoxGeometry(40, 1, 40, 96, 1, 96))] })
  const mesh = modelled('Ground', '/dense.glb', { shape: 'mesh', position: [0, -0.5, 0] })
  const balcony = box('Balcony', [15, 2.2, 15], [3, 0.2, 3])
  const fixture = await modelledFixture([mesh, balcony], { models })
  fixture.step(1)
  const grid = buildNavigationGrid3d(fixture.game, { from: { x: -15, y: 0, z: -15 }, to: { x: 15, y: 2.4, z: 15 }, multiFloor: true }, AGENT)
  const plan = planRoute3d(grid, { x: -15, y: -15, feet: 0 }, { x: 15, y: 15, feet: 2.4 })

  expect(grid.outOfWork?.()).toBe(true)
  expect(plan).toMatchObject({ kind: 'waypoints', reaches: false })
  if (plan.kind !== 'waypoints') return
  const last = defined(plan.waypoints.at(-1))
  expect(last.y).toBeGreaterThan(-15)
  expect(last.feet).toBeCloseTo(0, 3)
})

describe('buildNavigationGrid3d: what it reads, and when (issue #208)', () => {
  it('reads only the fixed level: sensors and bodies are not in the way', async () => {
    const grid = gridOf(
      await level([
        { name: 'Trigger', position: [0, 1, 2], components: [{ type: 'Collider', props: { sensor: true, size: [4, 2, 4] } }] },
        { name: 'Crate', position: [2, 0.5, 0], components: [{ type: 'Collider' }, { type: 'RigidBody', props: { gravityScale: 0 } }] },
      ]),
    )

    expect(grid.isWalkable(at(grid, 0.1, 2.1))).toBe(true)
    expect(grid.isWalkable(at(grid, 2.1, 0.1))).toBe(true)
  })

  it('samples a cell only when asked, and once', async () => {
    const game = await level([])
    const cast = vi.spyOn(game.query, 'cast')
    const grid = gridOf(game)
    expect(cast).not.toHaveBeenCalled()

    grid.isWalkable(at(grid, 0.1, 0.1))
    const once = cast.mock.calls.length
    grid.groundOf(at(grid, 0.1, 0.1))
    grid.supports(at(grid, 0.1, 0.1), 0)

    expect(once).toBe(2)
    expect(cast).toHaveBeenCalledTimes(once)
  })

  it('has nothing to stand on past the floor’s edge or before the physics module arrives', async () => {
    // The floor ends at x 20.
    const edge = buildNavigationGrid3d(await level([]), { from: { x: 19, y: 0, z: 0 }, to: { x: 22, y: 0, z: 0 } }, AGENT)
    const loading = await physicsFixture([FLOOR], { settle: false, game: { physics: () => new Promise(() => {}) } })
    const early = gridOf(loading.game)

    expect(edge.isWalkable(at(edge, 19.1, 0.1))).toBe(true)
    expect(edge.isWalkable(at(edge, 21.1, 0.1))).toBe(false)
    expect(early.isWalkable(at(early, 0.1, 0.1))).toBe(false)
  })
})
