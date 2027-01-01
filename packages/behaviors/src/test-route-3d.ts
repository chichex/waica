import { Component, RigidBody, SIMULATION_STEP, StateMachine, type Game, type GameOptions, type Point3d, type SceneComponentJson, type SceneEntityJson } from '@waica/engine'
import { vi } from 'vitest'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { Chaser } from './chaser.js'
import { MovingPlatform } from './moving-platform.js'
import * as navigation from './navigation-grid-3d.js'
import { Patrol } from './patrol.js'
import { planRoute3d, type RoutePlan } from './route-3d.js'

/** Steps the entity's Patrol or Chaser every Simulation Step, as their roles' states do. */
export class Driver extends Component {
  static override componentName = 'Driver'
  active = true
  override onUpdate(dt: number): void {
    if (!this.active) return
    this.entity.get(Patrol)?.step(dt)
    this.entity.get(Chaser)?.step(dt)
  }
}

export function box(name: string, [x, z]: [number, number], size: [number, number, number]): SceneEntityJson {
  return { name, position: [x, size[1] / 2, z], components: [{ type: 'Collider', props: { size } }] }
}

function movingPlatform(slab: SceneEntityJson): SceneEntityJson {
  return { ...slab, components: [...(slab.components ?? []), { type: 'MovingPlatform', props: { path: [[4, 0, 0]] } }] }
}

const AGENT = { radius: 0.4, height: 1.8, feet: -0.9, stepHeight: 0.3, maxSlope: 45 }

/** Plan at the scene's starting pose, before the platform has moved. */
async function planAlongZ(
  entities: SceneEntityJson[],
  { x, goal, multiFloor }: { x: number; goal: number; multiFloor: boolean },
  agent = AGENT,
): Promise<RoutePlan> {
  const { game } = await physicsFixture(entities, { components: { MovingPlatform } })
  try {
    const from = { x, y: 0, z: 0.25 }
    const to = { x, y: 0, z: goal }
    const grid = navigation.buildNavigationGrid3d(game, { from, to, multiFloor }, agent)
    return planRoute3d(grid, { x, y: from.z, feet: 0 }, { x, y: to.z, feet: 0 })
  } finally {
    game.dispose()
  }
}

/** Two slabs with tops at y = 0 and a 3 m gap between z = 3.875 and z = 6.875. */
export function planAcrossGap(bridge: 'moving' | 'fixed' | 'none', multiFloor: boolean, goal = 8.25): Promise<RoutePlan> {
  const slab = (name: string, z: number, length: number): SceneEntityJson => ({
    ...box(name, [0.25, z], [4, 0.5, length]), position: [0.25, -0.25, z],
  })
  const entities = [slab('Near slab', 1.875, 4), slab('Far slab', 8.875, 4)]
  const filler = slab('Bridge', 5.375, 3)
  if (bridge !== 'none') entities.push(bridge === 'moving' ? movingPlatform(filler) : filler)
  return planAlongZ(entities, { x: 0.25, goal, multiFloor })
}

export function planPastPlatform(multiFloor: boolean, width: 'thin' | 'wide', goal = 5.25): Promise<RoutePlan> {
  // The thin walker's line at x = 0.05 crosses the platform, but its footprint centred at x = 0.25 misses it.
  // The wide walker's footprint reaches the platform across the cell boundary at x = 0.5.
  const thin = width === 'thin'
  const platform = movingPlatform(box('Thin platform', [thin ? 0.025 : 0.6, 2.25], [0.15, 0.6, 0.2]))
  return planAlongZ([FLOOR, platform], { x: thin ? 0.05 : 0.25, goal, multiFloor }, thin ? { ...AGENT, radius: 0.1 } : AGENT)
}

export function planPastLowPlatform(obstacle: 'lintel' | 'step'): Promise<RoutePlan> {
  const base = obstacle === 'step' ? 0.2 : 0
  const platform = movingPlatform({
    ...box('Low platform', [0.25, 2.25], [2, 0.2, 1]), position: [0.25, base + 0.1, 2.25],
  })
  const other = obstacle === 'step'
    ? box('Step', [0.25, 2.25], [2, 0.2, 1])
    : { ...box('Lintel', [0.25, 2.25], [2, 0.2, 1]), position: [0.25, 2, 2.25] } satisfies SceneEntityJson
  return planAlongZ([FLOOR, platform, other], { x: 0.25, goal: 5.25, multiFloor: false })
}

export function walker(name: string, at: [number, number], driver: SceneComponentJson): SceneEntityJson {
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

export const prey = (at: [number, number], y = 0.9): SceneEntityJson => ({
  name: 'Player',
  position: [at[0], y, at[1]],
  components: [{ type: 'StateMachine', props: { role: 'player', states: { idle: {} } } }],
})

export function scheduledArena(entities: SceneEntityJson[], navigation3d?: GameOptions['navigation3d']): Promise<PhysicsFixture> {
  return physicsFixture([FLOOR, ...entities], { components: { RigidBody, Patrol, Chaser, Driver, StateMachine }, game: { navigation3d } })
}

export async function arena(entities: SceneEntityJson[]): Promise<PhysicsFixture> {
  const fixture = await scheduledArena(entities)
  fixture.step(1)
  return fixture
}

/** The x and z of `name` after each of `frames` steps. */
export function track(fixture: PhysicsFixture, name: string, frames: number): Array<{ x: number; z: number }> {
  const entity = defined(fixture.game.find(name))
  const seen: Array<{ x: number; z: number }> = []
  for (let frame = 0; frame < frames; frame += 1) {
    fixture.step(1)
    seen.push({ x: entity.position.x, z: entity.position.z })
  }
  return seen
}

const buildGrid = navigation.buildNavigationGrid3d

/** Count real grids, not calls to follow a Route. Find the mover at the grid's start. */
export function recordSearches() {
  const spy = vi.spyOn(navigation, 'buildNavigationGrid3d')
  const searches: Array<{ name: string; step: number; goal: number }> = []
  const origins: Point3d[] = []
  spy.mockImplementation((game, ends, agent) => {
    const { from } = ends
    origins.push(from)
    const mover = game.entities.find(({ position, name }) => name !== 'Player' && position.x === from.x && position.z === from.z && position.y + agent.feet === from.y)
    searches.push({ name: defined(mover).name, step: Math.round(game.time.now / SIMULATION_STEP), goal: ends.to.x })
    return buildGrid(game, ends, agent)
  })
  return { searches, origins, stop: () => spy.mockRestore() }
}

export function frame(game: Game, steps: number): void {
  ;(game as unknown as { runFrame(steps: number): void }).runFrame(steps)
}
