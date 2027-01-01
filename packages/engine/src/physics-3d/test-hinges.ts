import { Vector3 } from 'three/webgpu'
import type { SceneEntityJson } from '../scene.js'
import type { SceneSimulationJson } from '../scene-simulation.js'
import { worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import type { RapierBody, RapierJoint, RapierRevolute } from './rapier-module.js'
import type { Props } from './test-character-overlap.js'

export const ZERO_GRAVITY: SceneSimulationJson = { gravity: [0, 0, 0] }

export function door(props: Props = {}): SceneEntityJson {
  return {
    name: 'Door', position: [1, 1.15, 0], components: [
      { type: 'Collider', props: { size: [2, 2.2, 0.14] } },
      { type: 'RigidBody', props: { hingeEnabled: true, hingePivot: [-1, 0, 0], angularDamping: 1, ...props } },
    ],
  }
}

export function live(fixture: PhysicsFixture, name = 'Door') {
  const entity = defined(fixture.game.find(name))
  const world = worldOf(fixture.game)
  const { body, rigid } = defined(world.recordOf(entity))
  return { entity, world, body, rigid: defined(rigid), state: () => defined(worldOf(fixture.game).hingeStateOf(entity)) }
}

export function revoluteOf(fixture: PhysicsFixture, body: RapierBody): RapierRevolute {
  const { raw, R } = worldOf(fixture.game)
  let found: RapierRevolute | undefined
  raw.impulseJoints.forEach((joint) => {
    if (joint instanceof R.RevoluteImpulseJoint && joint.body2().handle === body.handle) found = joint
  })
  return defined(found)
}

export const BALL_LINK = {
  type: 'RigidBody', props: { hingeEnabled: true, hingeType: 'ball', hingePivot: [0, 0.5, 0], linearDamping: 2, angularDamping: 2 },
}

export const CHAIN: SceneEntityJson[] = [
  { name: 'Tip', position: [0, 1.5, 0], components: [{ type: 'Collider', props: { size: [0.18, 1.1, 0.18] } }, { ...BALL_LINK, props: { ...BALL_LINK.props, hingeTarget: 'Middle' } }] },
  { name: 'Middle', position: [0, 2.5, 0], components: [{ type: 'Collider', props: { size: [0.18, 1.1, 0.18] } }, { ...BALL_LINK, props: { ...BALL_LINK.props, hingeTarget: 'Top' } }] },
  { name: 'Top', position: [0, 3.5, 0], components: [{ type: 'Collider', props: { size: [0.18, 1.1, 0.18] } }, { ...BALL_LINK, props: { ...BALL_LINK.props, hingeTarget: 'Anchor' } }] },
]

export function ballOf(fixture: PhysicsFixture, body: RapierBody): RapierJoint {
  const { raw } = worldOf(fixture.game)
  let found: RapierJoint | undefined
  raw.impulseJoints.forEach((joint) => {
    if (joint.body2().handle === body.handle) found = joint
  })
  return defined(found)
}

export function gapOf(joint: RapierJoint): number {
  const at = (body: RapierBody, { x, y, z }: { x: number; y: number; z: number }): Vector3 =>
    new Vector3(x, y, z).applyQuaternion(body.rotation()).add(body.translation())
  return at(joint.body1(), joint.anchor1()).distanceTo(at(joint.body2(), joint.anchor2()))
}
