import { Chaser, CHASER_ROLE, CHASER_STATE_GRAPH, Patrol, PATROLLER_ROLE, PATROLLER_STATE_GRAPH } from '@waica/behaviors'
import { Collider, installArchetype, Model, RigidBody, StateMachine, Sun, type SceneEntityJson, type Vec3Json } from '@waica/engine'
import type { ScenarioPlan } from './scenarios.ts'

function installNavigationRoles(): void {
  installArchetype({ roles: { chaser: CHASER_ROLE, patroller: PATROLLER_ROLE, player: { description: 'A fixed goal for Chasers.' } } })
}

function block(name: string, position: Vec3Json, size: Vec3Json): SceneEntityJson {
  return {
    name, position, scale: size,
    components: [{ type: 'Collider' }, { type: 'Model', props: { shape: 'box', color: 0xb7a78d } }],
  }
}

function mover(index: number, type: 'Chaser' | 'Patrol'): SceneEntityJson {
  const x = ((index % 5) - 2) * 1.1
  const z = 2.1 + Math.floor(index / 5) * 1.1
  return {
    name: `${type}-${index}`,
    position: [x, 0.9, type === 'Chaser' ? -z : z],
    components: [
      { type: 'Model', props: { shape: 'box', size: 0.85, color: type === 'Chaser' ? 0xa93746 : 0x5460be } },
      { type: 'Collider', props: { shape: 'capsule', radius: 0.35, height: 1.8 } },
      { type: 'RigidBody', props: { type: 'kinematic' } },
      { type, props: type === 'Chaser' ? { range: 12 } : { axis: 'vertical', distance: 4 } },
      { type: 'StateMachine', props: type === 'Chaser' ? { role: 'chaser', ...CHASER_STATE_GRAPH } : { role: 'patroller', ...PATROLLER_STATE_GRAPH } },
    ],
  }
}

/** A small walled room with no shadow or asset work hiding the activation burst. */
export function navigationMovers(n: number): ScenarioPlan {
  const entities: SceneEntityJson[] = [
    block('Floor', [0, -0.5, 0], [18, 1, 16]),
    block('North', [0, 1, -8], [18, 2, 0.4]),
    block('South', [0, 1, 8], [18, 2, 0.4]),
    block('East', [9, 1, 0], [0.4, 2, 16]),
    block('West', [-9, 1, 0], [0.4, 2, 16]),
    block('Chaser partition', [0, 1, 0], [6, 2, 0.4]),
    block('Patrol partition', [0, 1, 5], [6, 2, 0.4]),
    { name: 'Player', position: [0, 0, 1.5], components: [{ type: 'StateMachine', props: { role: 'player', states: { idle: {} } } }] },
    { name: 'Daylight', components: [{ type: 'Sun', props: { direction: [-0.5, -1, -0.35], intensity: 3 } }] },
  ]
  for (let i = 0; i < n / 2; i += 1) entities.push(mover(i, 'Chaser'), mover(i, 'Patrol'))
  return {
    scene: {
      waicaScene: 3, render: { space: '3d', shadows: { quality: 'off' } },
      camera: { kind: 'perspective', position: [10, 18, 20], target: [0, 0, 0], fov: 50 },
      entities,
    },
    registry: { components: { Collider, Model, RigidBody, StateMachine, Sun, Chaser, Patrol } },
    installRoles: installNavigationRoles,
    preload: [],
    warmupFrames: 5,
    steps: 20,
  }
}
