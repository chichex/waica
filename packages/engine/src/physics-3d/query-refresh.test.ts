// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) => (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()))

import { Collider } from '../components/collider.js'
import { RigidBody } from '../components/rigid-body.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { crate, FLOOR, physicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'

use3dTestEnvironment()

const DOWN = { x: 0, y: -1, z: 0 }
const WALKER = {
  name: 'Walker', position: [5, 0.02, 5] as [number, number, number],
  components: [{ type: 'Collider', props: { shape: 'capsule', radius: 0.35, height: 2.3, offset: [0, 1.15, 0] } }, { type: 'RigidBody', props: { type: 'kinematic' } }],
}
const CARRIER = { name: 'Carrier', position: [-6, 4, -6] as [number, number, number], components: [] }
const SHIELD = { name: 'Shield', parent: 'Carrier', position: [0, 0, 1] as [number, number, number], components: [{ type: 'Collider', props: { size: [1, 1, 0.2] } }] }

async function scene(extras = 0) {
  const crates = Array.from({ length: extras }, (_, index) => ({
    name: `Crate ${index}`, position: [-14 + (index % 8) * 3, 0.5, 12 - Math.floor(index / 8) * 3] as [number, number, number],
    components: [{ type: 'Collider', props: { size: [1, 1, 1] } }],
  }))
  const fixture = await physicsFixture([FLOOR, WALKER, CARRIER, SHIELD, ...crates])
  const walker = defined(defined(fixture.game.find('Walker')).get(RigidBody))
  const floorBelow = (x: number, z: number): string | undefined => fixture.game.query.ray({ x, y: 30, z }, DOWN, 100)?.entity.name
  return { ...fixture, walker, floorBelow }
}

it.each([0, 24])('keeps the world visible to queries after a body is moved, spawned or removed between steps (%i crates)', async (extras) => {
  const { game, step, walker, floorBelow } = await scene(extras)
  const carrier = defined(game.find('Carrier'))
  step(5)
  const seen: (string | undefined)[] = []
  for (let round = 0; round < 40; round++) {
    // A fixed child follows its parent: its body is put at the new place before the step.
    carrier.position.set(-6 + round * 0.25, 4 + (round % 3), -6)
    step(1)
    seen.push(floorBelow(12, -12))
    const spawned = game.spawn(`Spawned ${round}`)
    spawned.position.set(9, 6 + round, 9)
    spawned.add(Collider, { size: [0.5, 0.5, 0.5] })
    seen.push(floorBelow(12, -12), game.query.ray({ x: 9, y: 40 + round, z: 9 }, DOWN, 100)?.entity.name)
    if (round % 2) spawned.destroy()
    seen.push(floorBelow(12, -12))
    expect(walker.grounded, `round ${round}`).toBe(true)
  }

  expect(seen.filter((name, index) => index % 4 !== 2).every((name) => name === 'Floor')).toBe(true)
  expect(seen.filter((name, index) => index % 4 === 2).every((name) => name?.startsWith('Spawned'))).toBe(true)
})

it.each([
  ['dynamic', [crate('A', 2), crate('B', 4), crate('C', 6)]],
  ['kinematic', ['A', 'B', 'C'].map((name, index) => ({ ...WALKER, name, position: [index * 3, 0.02, 0] as [number, number, number] }))],
])('steps after a query made before the first step and the removal of a %s body', async (_kind, bodies) => {
  const { game, step } = await physicsFixture([FLOOR, ...bodies])
  const floorBelow = (): string | undefined => game.query.ray({ x: 12, y: 30, z: -12 }, DOWN, 100)?.entity.name

  expect(floorBelow()).toBe('Floor')
  defined(game.find('A')).destroy()
  step(3)

  expect(floorBelow()).toBe('Floor')
  expect(game.find('B')?.alive).toBe(true)
})
