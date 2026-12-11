// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { authoringDefaults, installArchetype, MemorySaveBackend, StateMachine, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { FLOOR, physicsFixture, type PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { CharacterMotor } from './character-motor.js'
import { CHARACTER_ROLE, CHARACTER_STATE_GRAPH } from './character-states.js'
import { Checkpoint } from './checkpoint.js'
import { Health } from './health.js'
import { Respawnable } from './respawnable.js'

// Issue #300: the active checkpoint is kept in a Save, and touching one can autosave (ADR 0037).

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: CHARACTER_ROLE } }))
afterEach(() => {
  vi.unstubAllGlobals()
})

const BINDINGS = { left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'], jump: ['Space'], dodge: ['KeyC'] }

const PLAYER: SceneEntityJson = {
  name: 'Player',
  position: [0, 0.9, 0],
  components: [
    { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } },
    { type: 'RigidBody', props: { type: 'kinematic' } },
    { type: 'CharacterMotor' },
    { type: 'Health', props: { max: 6 } },
    { type: 'Respawnable' },
    { type: 'StateMachine', props: { role: 'player', ...CHARACTER_STATE_GRAPH } },
  ],
}

const checkpoint = (name: string, x: number, props: Record<string, unknown> = {}): SceneEntityJson => ({
  name,
  position: [x, 1, 0],
  components: [{ type: 'Collider', props: { size: [1, 2, 2], sensor: true } }, { type: 'Checkpoint', props: { spawnOffset: [0, -0.1, 1], ...props } }],
})

async function course(backend: MemorySaveBackend, autosave = false): Promise<PhysicsFixture> {
  const fixture = await physicsFixture([FLOOR, PLAYER, checkpoint('First', 3, { autosave }), checkpoint('Second', 6)], {
    components: { StateMachine, CharacterMotor, Health, Respawnable, Checkpoint },
    game: { bindings: BINDINGS, saves: { backend } },
  })
  fixture.step(20)
  return fixture
}

const player = (fixture: PhysicsFixture) => defined(fixture.game.find('Player'))
const isActive = (fixture: PhysicsFixture, name: string): boolean => defined(defined(fixture.game.find(name)).get(Checkpoint)).active

function walkPast(fixture: PhysicsFixture, x: number): void {
  fixture.bridge.control({ operation: 'hold', action: 'right' })
  for (let frame = 0; frame < 240 && player(fixture).position.x < x; frame += 1) fixture.step(1)
  fixture.bridge.control({ operation: 'release', action: 'right' })
  fixture.step(10)
}

it('declares autosave as an authored param, off by default', () => {
  expect(Checkpoint.params.autosave).toEqual({ label: 'Save on touch' })
  expect(authoringDefaults(Checkpoint)).toMatchObject({ autosave: false })
})

it('keeps only the active checkpoint in a Save', async () => {
  const fixture = await course(new MemorySaveBackend())
  expect(fixture.game.saves.capture().entities).toEqual([])
  walkPast(fixture, 3.5)
  expect(fixture.game.saves.capture().entities).toEqual([{ path: ['First'], components: { Checkpoint: { active: true } } }])
})

it('saves to the autosave slot when the player touches one with autosave, and not otherwise', async () => {
  const backend = new MemorySaveBackend()
  const fixture = await course(backend, true)
  walkPast(fixture, 3.5)
  const saved = defined(await fixture.game.saves.read())
  expect(saved.entities).toEqual([{ path: ['First'], components: { Checkpoint: { active: true } } }])

  // Second does not autosave: touching it leaves the autosave where First wrote it.
  walkPast(fixture, 6.5)
  expect(defined(await fixture.game.saves.read()).entities).toEqual(saved.entities)
})

it('puts a new Game’s player at the saved checkpoint, active, and respawns it there after a death', async () => {
  const backend = new MemorySaveBackend()
  const first = await course(backend, true)
  walkPast(first, 3.5)
  await first.game.saves.read()
  first.game.dispose()

  const second = await course(backend)
  expect(await second.game.saves.load()).toBe(true)
  second.step(2)
  expect([isActive(second, 'First'), isActive(second, 'Second')]).toEqual([true, false])
  expect(player(second).position.x).toBeCloseTo(3, 1)
  expect(player(second).position.z).toBeCloseTo(1, 1)

  player(second).position.set(-4, 0.9, 0)
  defined(player(second).get(Respawnable)).respawn()
  second.step(2)
  expect(player(second).position.x).toBeCloseTo(3, 1)
})

it('restores the active flag in a scene with no player, and ignores state that is not its own', async () => {
  const fixture = await physicsFixture([FLOOR, checkpoint('First', 3), checkpoint('Second', 6)], { components: { Checkpoint } })
  const first = defined(defined(fixture.game.find('First')).get(Checkpoint))
  const second = defined(defined(fixture.game.find('Second')).get(Checkpoint))
  second.active = true

  first.restoreState({ active: true })
  expect([first.active, second.active]).toEqual([true, false])
  second.restoreState('not a checkpoint state')
  expect([first.active, second.active]).toEqual([true, false])
})
