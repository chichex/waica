import { RigidBody, StateMachine, type SceneEntityJson } from '@waica/engine'
import { physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { Chaser } from './chaser.js'
import { MovingPlatform } from './moving-platform.js'
import { feetOf } from './navigation-grid-3d.js'
import { Patrol } from './patrol.js'
import { box, Driver, walker } from './test-route-3d.js'

export const JUMP = { jumpHeight: 0.9, jumpDistance: 2.1 }
export const FLOOR = pad('Floor', { x: 0, width: 12, top: 0 })
export const NEAR = pad('Near', { x: -1.5, width: 3, top: 0 })
export const FAR = pad('Far', { x: 2.4, width: 3.2, top: 0 })

export function pad(name: string, { x, width, top, z = 0.25, depth = 4 }: { x: number; width: number; top: number; z?: number; depth?: number }): SceneEntityJson {
  return { ...box(name, [x, z], [width, 0.3, depth]), position: [x, top - 0.15, z] }
}

export function mover(x: number, top: number, { patrol = false, rigid = {}, collider = {}, ...limits }: { [key: string]: unknown; patrol?: boolean; rigid?: Record<string, unknown>; collider?: Record<string, unknown> } = {}): SceneEntityJson {
  const entity = walker('Mover', [x, 0.25], { type: patrol ? 'Patrol' : 'Chaser', props: { multiFloor: true, range: 15, speed: 3, distance: 3.52, ...limits } })
  return {
    ...entity, position: [x, top + 0.9, 0.25],
    components: entity.components?.map((component) => {
      const props = component.type === 'RigidBody' ? rigid : component.type === 'Collider' ? collider : {}
      return { ...component, props: { ...component.props, ...props } }
    }),
  }
}

export function stage(entities: SceneEntityJson[]): Promise<PhysicsFixture> {
  return physicsFixture(entities, { components: { Chaser, Patrol, Driver, StateMachine, MovingPlatform } })
}

export function run({ game, step }: PhysicsFixture, frames: number) {
  const entity = defined(game.find('Mover'))
  const body = defined(entity.get(RigidBody))
  return Array.from({ length: frames }, () => {
    step(1)
    return { x: entity.position.x, z: entity.position.z, feet: feetOf(entity).y, grounded: body.grounded }
  })
}
