// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Collider } from './components/collider.js'
import { RigidBody } from './components/rigid-body.js'
import { loadScene } from './scene.js'
import { ready3dGame, registryOf, runtimeBridgeOf, use3dTestEnvironment } from './test-game-3d.js'
import { crate, FLOOR, physicsFixture } from './test-physics-3d.js'
import { loadRapier } from './physics-3d/rapier-module.js'
import { table } from './physics-3d/test-compound-collider.js'
import { door } from './physics-3d/test-hinges.js'
import { modelled, modelledFixture, ShapedModels, solidOf } from './physics-3d/test-model-collider.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

describe('Runtime Snapshot physics section (CA-17)', () => {
  it('reports the state, the scene gravity and every body in spawn order', async () => {
    const { snapshot, step } = await physicsFixture([FLOOR, crate('Crate', 5)], { simulation: { gravity: [0, -3, 0] } })

    const before = snapshot()
    expect(before.physics?.state).toBe('ready')
    expect(before.physics?.gravity).toEqual([0, -3, 0])
    expect(before.physics?.bodies).toEqual([
      { entity: 'Floor', id: 'entity-1', type: 'fixed', velocity: [0, 0, 0], grounded: false },
      { entity: 'Crate', id: 'entity-2', type: 'dynamic', velocity: [0, 0, 0], grounded: false },
    ])

    step(10)

    const falling = defined(snapshot().physics?.bodies[1])
    expect(falling.velocity[1]).toBeCloseTo(-3 * (10 / 60), 3)
    expect(falling.velocity[0]).toBe(0)
    expect(snapshot().entities.map((entity) => entity.id)).toEqual(['entity-1', 'entity-2'])
  })

  it('reports the measured hinge angle in degrees, not the return setting', async () => {
    const leaf = { name: 'Door', components: [{ type: 'Collider' }, { type: 'RigidBody', props: { hingeEnabled: true, hingeReturn: true } }] }
    const { game, snapshot, step } = await physicsFixture([leaf, FLOOR], { simulation: { gravity: [0, 0, 0] } })
    step(1)
    defined(game.find('Door')?.get(RigidBody)).restoreState?.([42, 0])
    expect(snapshot().physics?.bodies[0]?.hingeAngle).toBeCloseTo(42, 5)
    expect(snapshot().physics?.bodies[1]).not.toHaveProperty('hingeAngle')
    expect(snapshot().physics?.bodies).toHaveLength(2)
  })

  it('rounds velocities to 1e-6', async () => {
    const { game, snapshot } = await physicsFixture([crate('Crate', 5)], { simulation: { gravity: [0, 0, 0] } })
    const body = defined(game.find('Crate')?.get(RigidBody))

    body.linearVelocity = { x: 0.123456789, y: -2.0000004, z: 1e-9 }

    expect(snapshot().physics?.bodies[0]?.velocity).toEqual([0.123457, -2, 0])
  })
})

it('shows the ball selector without a hinge angle or extra fields on existing bodies', async () => {
  const swivel = { ...door({ hingeType: 'ball' }), name: 'Swivel', position: [10, 2, 0] as [number, number, number] }
  const { snapshot, step } = await physicsFixture([door(), swivel, crate('Crate', 5)])
  step(1)
  const { entities, physics } = snapshot()
  const state = (index: number) => entities[index]?.components.find(({ type }) => type === 'RigidBody')?.state
  expect(state(0)).toHaveProperty('hingeEnabled', true)
  expect(state(0)).not.toHaveProperty('hingeType')
  expect(state(1)).toHaveProperty('hingeType', 'ball')
  expect(state(2)).not.toHaveProperty('hingeType')
  expect(physics?.bodies[0]).toHaveProperty('hingeAngle')
  expect(physics?.bodies[1]).not.toHaveProperty('hingeAngle')
})

const still = { velocity: [0, 0, 0], grounded: false }

describe('Runtime Snapshot physics section: cylinders, meshes and hulls (issue #466)', () => {
  it('names the shape of each, and of no other', async () => {
    const shapes = ['box', 'cylinder', 'mesh', 'hull'] as const
    const { snapshot } = await modelledFixture(shapes.map((shape, index) => solidOf(shape, { name: shape, position: [index * 5, 0, 0], size: [1, 1, 1] })))

    expect(snapshot().physics?.bodies).toEqual([
      { entity: 'box', id: 'entity-1', type: 'fixed', ...still },
      { entity: 'cylinder', id: 'entity-2', type: 'fixed', ...still, shape: 'cylinder' },
      { entity: 'mesh', id: 'entity-3', type: 'fixed', ...still, shape: 'mesh' },
      { entity: 'hull', id: 'entity-4', type: 'fixed', ...still, shape: 'hull' },
    ])
  })

  it('names the shape a body was built with, though its Collider says another now', async () => {
    const { game, snapshot } = await modelledFixture([solidOf('cylinder', { name: 'Drum', position: [0, 0, 0], size: [1, 1, 1] }), FLOOR])

    defined(game.find('Drum')?.get(Collider)).shape = 'box'
    defined(game.find('Floor')?.get(Collider)).shape = 'hull'

    expect(snapshot().physics?.bodies.map(({ shape }) => shape)).toEqual(['cylinder', undefined])
  })
})

describe('Runtime Snapshot physics section: a body of several shapes (issue #472)', () => {
  it('lists its extra shapes in order, as they were built, and adds nothing to one of a single shape', async () => {
    const drum = solidOf('cylinder', { name: 'Drum', position: [9, 0, 0], size: [1, 1, 1], shapes: [{ shape: 'sphere' }, {}] })
    const { game, snapshot } = await physicsFixture([FLOOR, table('Table'), drum])
    defined(game.find('Table')?.get(Collider)).shapes = []

    expect(snapshot().physics?.bodies).toEqual([
      { entity: 'Floor', id: 'entity-1', type: 'fixed', ...still },
      { entity: 'Table', id: 'entity-2', type: 'fixed', ...still, shapes: ['box', 'box', 'box', 'box'] },
      { entity: 'Drum', id: 'entity-3', type: 'fixed', ...still, shape: 'cylinder', shapes: ['sphere', 'box'] },
    ])
  })
})

describe('Runtime Snapshot physics section: a Collider with no body (issue #466)', () => {
  it('says why a Collider that takes its Model’s shape has no body, and creates none', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const models = new ShapedModels()
    models.hold('/slow.glb')
    models.failUrl('/missing.glb')
    const { game, snapshot } = await modelledFixture(
      [
        modelled('Slow', '/slow.glb', { shape: 'mesh' }),
        FLOOR,
        modelled('Missing', '/missing.glb', { shape: 'hull', extra: [{ type: 'RigidBody' }] }),
        { name: 'Bare', components: [{ type: 'Collider', props: { shape: 'hull' } }] },
      ],
      { models, settle: false },
    )
    const missing = () => snapshot().physics?.bodies.find(({ entity }) => entity === 'Missing')?.noBody
    await vi.waitFor(() => expect(missing()).toMatch(/failed to load/))

    expect(snapshot().physics?.bodies).toEqual([
      { entity: 'Slow', id: 'entity-1', type: 'fixed', ...still, shape: 'mesh', noBody: 'the file of its Model is still loading' },
      { entity: 'Floor', id: 'entity-2', type: 'fixed', ...still },
      { entity: 'Missing', id: 'entity-3', type: 'dynamic', ...still, shape: 'hull', noBody: 'the file of its Model failed to load' },
      { entity: 'Bare', id: 'entity-4', type: 'fixed', ...still, shape: 'hull', noBody: 'a hull needs a Model with a glb (src) on the same entity' },
    ])
    expect(game.physics.world?.raw.bodies.len()).toBe(1)
  })
})

describe('Runtime Snapshot physics section: other states (CA-17)', () => {
  it('reports a loading world with no bodies yet', async () => {
    const { snapshot } = await physicsFixture([FLOOR], { game: { physics: () => new Promise(() => {}) }, settle: false })

    expect(snapshot().physics).toEqual({ state: 'loading', gravity: [0, -9.81, 0], bodies: [] })
  })

  it('reports a failed world', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, snapshot } = await physicsFixture([FLOOR], { game: { physics: () => Promise.reject(new Error('no wasm')) } })
    await game.assets.ready()

    expect(snapshot().physics?.state).toBe('failed')
  })

  it('has no physics key in a 2D scene', async () => {
    const { game } = await ready3dGame(undefined, undefined, { physics: loadRapier })
    loadScene(game, { waicaScene: 3, entities: [{ name: 'Lone' }] }, registryOf({}))

    const snapshot = runtimeBridgeOf(game).inspect({})

    expect(Object.keys(snapshot)).not.toContain('physics')
  })

  it('is never filtered by entity or component filters', async () => {
    const { bridge } = await physicsFixture([FLOOR, crate('Crate', 5)])

    const filtered = bridge.inspect({ entity_names: ['Crate'], component_types: ['Collider'] })

    expect(filtered.entities.map((entity) => entity.name)).toEqual(['Crate'])
    expect(filtered.physics?.bodies.map((body) => body.entity)).toEqual(['Floor', 'Crate'])
  })

  it('truncates bodies from the end, with a marker, when the snapshot outgrows 1 MiB', async () => {
    // Long names: the entities go first, and what is left of the bodies still outgrows the cap.
    const longName = (index: number): string => `${'x'.repeat(20_000)}${index}`
    const boxes = Array.from({ length: 60 }, (_, index) => crate(longName(index), 1 + index * 2))
    const { snapshot } = await physicsFixture(boxes, { simulation: { gravity: [0, 0, 0] } })

    const capped = snapshot()

    const kept = defined(capped.physics).bodies.length
    expect(kept).toBeGreaterThan(0)
    expect(kept).toBeLessThan(60)
    expect(capped.projectionIssues).toContainEqual({ path: `physics.bodies[${kept}]`, marker: 'truncated', omitted: 60 - kept })
    expect(JSON.stringify(capped).length).toBeLessThanOrEqual(1024 * 1024)
  }, 20_000)
})
