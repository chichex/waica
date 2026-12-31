import { afterEach } from 'vitest'
import { RigidBody, type Game, type SceneEntityJson, type Vec3Json } from '@waica/engine'
import { physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { MovingPlatform } from './moving-platform.js'

export const block = (name: string, position: Vec3Json, size: Vec3Json): SceneEntityJson => ({
  name, position, components: [{ type: 'Collider', props: { size, friction: 0 } }],
})

export const platform = (props: Record<string, unknown>, at: Vec3Json = [0, 0, 0]): SceneEntityJson => ({
  name: 'Lift', position: at,
  components: [{ type: 'Collider', props: { size: [2, 0.4, 2], friction: 0 } }, { type: 'MovingPlatform', props }],
})

export const walker = (position: Vec3Json = [0, 0.82, 0]): SceneEntityJson => ({
  name: 'Walker', position,
  components: [{ type: 'Collider', props: { shape: 'capsule', radius: 0.3, height: 1.2 } }, { type: 'RigidBody', props: { type: 'kinematic' } }],
})

export const box = (name: string, position: Vec3Json, linearDamping = 0): SceneEntityJson => ({
  name, position,
  components: [{ type: 'Collider', props: { size: [0.6, 0.6, 0.6], friction: 0 } }, { type: 'RigidBody', props: { lockRotations: true, linearDamping } }],
})

const games: Game[] = []
afterEach(() => { for (const game of games.splice(0)) game.dispose() })

export async function course(entities: SceneEntityJson[]): Promise<PhysicsFixture> {
  const fixture = await physicsFixture(entities, { components: { MovingPlatform } })
  games.push(fixture.game)
  return fixture
}

export const position = ({ game }: PhysicsFixture, name: string) => defined(game.find(name)).position
export const walkerBody = ({ game }: PhysicsFixture) => defined(defined(game.find('Walker')).get(RigidBody))
export const state = (fixture: PhysicsFixture) => fixture.snapshot().entities.find(({ name }) => name === 'Lift')?.components.find(({ type }) => type === 'MovingPlatform')?.state
