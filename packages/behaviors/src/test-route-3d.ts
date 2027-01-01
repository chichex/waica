import { Component, RigidBody, SIMULATION_STEP, StateMachine, type Game, type GameOptions, type SceneComponentJson, type SceneEntityJson } from '@waica/engine'
import { vi } from 'vitest'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { Chaser } from './chaser.js'
import * as navigation from './navigation-grid-3d.js'
import { Patrol } from './patrol.js'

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
  spy.mockImplementation((game, ends, agent) => {
    const { from } = ends
    const mover = game.entities.find(({ position, name }) => name !== 'Player' && position.x === from.x && position.z === from.z && position.y + agent.feet === from.y)
    searches.push({ name: defined(mover).name, step: Math.round(game.time.now / SIMULATION_STEP), goal: ends.to.x })
    return buildGrid(game, ends, agent)
  })
  return { searches, stop: () => spy.mockRestore() }
}

export function frame(game: Game, steps: number): void {
  ;(game as unknown as { runFrame(steps: number): void }).runFrame(steps)
}
