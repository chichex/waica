// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, StateMachine, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { FLOOR, physicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { CharacterMotor } from './character-motor.js'
import { CHARACTER_ROLE, CHARACTER_STATE_GRAPH } from './character-states.js'
import { Spawner } from './spawner.js'

// Issue #201: in a 3D scene a Spawner spawns at its position plus its offset,
// z included, and its range is measured in 3D.

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: CHARACTER_ROLE } }))
afterEach(() => {
  vi.unstubAllGlobals()
})

const PLAYER: SceneEntityJson = {
  name: 'Player',
  position: [0, 0.9, 9],
  components: [
    { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
    { type: 'RigidBody', props: { type: 'kinematic' } },
    { type: 'CharacterMotor' },
    { type: 'StateMachine', props: { role: 'player', ...CHARACTER_STATE_GRAPH } },
  ],
}

const CRYPT: SceneEntityJson = {
  name: 'Crypt',
  position: [1, 0, 2],
  components: [{ type: 'Spawner', props: { prefab: 'characters/skeleton', range: 6, offset: [0, 0.5, -1] } }],
}

it('spawns at its position plus its offset once the player comes within range', async () => {
  const fixture = await physicsFixture([FLOOR, PLAYER, CRYPT], { components: { StateMachine, CharacterMotor, Spawner } })
  fixture.registry.prefabs = { 'characters/skeleton': { waicaPrefab: 1, type: 'character', components: [] } }
  fixture.step(30)
  expect(fixture.game.find('Crypt-1')).toBeUndefined()

  defined(fixture.game.find('Player')).position.set(0, 0.9, 6)
  fixture.step(2)
  const { x, y, z } = defined(fixture.game.find('Crypt-1')).position
  expect([x, y, z]).toEqual([1, 0.5, 1])
})
