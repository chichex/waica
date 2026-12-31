// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { RigidBody } from '../components/rigid-body.js'
import type { SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { crate, FLOOR, physicsFixture, worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import type { BodyRecord } from './body-sync.js'
import { bodyOf, entityOf, REST, settled, walker } from './test-character-overlap.js'
import { table } from './test-compound-collider.js'
import { boxFile, modelled, modelledFixture, ShapedModels } from './test-model-collider.js'

// Issue #472, ADR 0072: several collision shapes on one entity.

use3dTestEnvironment()
afterEach(() => {
  vi.restoreAllMocks()
})

const RIGID = { type: 'RigidBody', props: { mass: 10 } }
const recordOf = (fixture: PhysicsFixture, name: string): BodyRecord | undefined => worldOf(fixture.game).recordOf(defined(fixture.game.find(name)))

describe('a table that falls', () => {
  it('rests on its legs, upright', async () => {
    const fixture = await physicsFixture([FLOOR, table('Table', { position: [0, 2, 0], extra: [RIGID] })])

    fixture.step(240)

    const { position, node } = defined(fixture.game.find('Table'))
    expect(position.y).toBeCloseTo(0, 2)
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(node.quaternion).y).toBeCloseTo(1, 4)
    expect(recordOf(fixture, 'Table')?.body.isSleeping()).toBe(true)
  })

  it('holds up what falls on its top', async () => {
    const fixture = await physicsFixture([FLOOR, table('Table', { extra: [RIGID] }), crate('Crate', 3)])

    fixture.step(240)

    expect(fixture.game.find('Crate')?.position.y).toBeCloseTo(1.1 + 0.5, 1)
  })
})

describe('a walker and a fixed table', () => {
  // The underside of its top is at 2.2 and its legs reach 0.2 in from x and z of ±2.
  const TABLE = table('Table', { width: 4, height: 2.4 })

  it('passes under its top, from one side to the other', async () => {
    const fixture = await physicsFixture([FLOOR, TABLE, walker([-4, REST, 0])])
    bodyOf(fixture).desiredVelocity = { x: 4, z: 0 }

    fixture.step(120)

    expect(entityOf(fixture).position.x).toBeCloseTo(4, 1)
    expect(entityOf(fixture).position.y).toBeCloseTo(REST, 2)
  })

  it('is stopped by a leg', async () => {
    const fixture = await physicsFixture([FLOOR, TABLE, walker([-4, REST, 1.9])])
    bodyOf(fixture).desiredVelocity = { x: 4, z: 0 }

    fixture.step(60)

    expect(entityOf(fixture).position.x).toBeLessThan(-2 - 0.4 + 0.001)
    expect(entityOf(fixture).position.x).toBeGreaterThan(-2 - 0.4 - 0.05)
  })

  it('stands on it', async () => {
    const fixture = await physicsFixture([FLOOR, TABLE, walker([0, 2.4 + REST, 0])])

    expect(settled(fixture)).toEqual([0, expect.closeTo(2.4 + REST, 3), 0])
    expect(bodyOf(fixture).grounded).toBe(true)
  })
})

describe('the mass of a body of several shapes', () => {
  // The top is 0.8 of volume at y = 1 and each leg 0.036 at y = 0.45.
  const MIDDLE = (0.8 * 1 + 4 * 0.036 * 0.45) / (0.8 + 4 * 0.036)

  function expectShared({ body, shapes }: BodyRecord): void {
    expect(body.mass()).toBeCloseTo(10, 4)
    expect(shapes.map((shape) => shape.mass())).toEqual([0.8, 0.036, 0.036, 0.036, 0.036].map((volume) => expect.closeTo((10 * volume) / 0.944, 4) as number))
    const { x, y, z } = body.localCom()
    expect([x, y, z]).toEqual([0, MIDDLE, 0].map((value) => expect.closeTo(value, 5) as number))
  }

  it('is the RigidBody’s, split by their volume, for an impulse before the first step too', async () => {
    const fixture = await physicsFixture([table('Table', { extra: [RIGID] })], { simulation: { gravity: [0, 0, 0] } })
    const record = defined(recordOf(fixture, 'Table'))
    expectShared(record)

    defined(fixture.game.find('Table')?.get(RigidBody)).applyImpulse({ x: 20, y: 0, z: 0 })
    expect(record.body.linvel().x).toBeCloseTo(2, 4)

    fixture.step(30)
    expectShared(record)
    expect(fixture.game.find('Table')?.position.x).toBeCloseTo(1, 3)
  })

  it('is the same in a world built again in the order of its entities', async () => {
    const models = new ShapedModels()
    models.hold(boxFile([1, 1, 1]))
    const scene = [modelled('Rock', boxFile([1, 1, 1]), { shape: 'hull', position: [9, 0, 0] }), table('Table', { extra: [RIGID] })]
    const fixture = await modelledFixture(scene, { models, settle: false })
    await vi.waitFor(() => expect(recordOf(fixture, 'Table')).toBeDefined())
    const first = recordOf(fixture, 'Table')
    models.release(boxFile([1, 1, 1]))
    await fixture.game.assets.ready()

    fixture.step(1)

    const again = defined(recordOf(fixture, 'Table'))
    expect(again === first).toBe(false)
    expectShared(again)
  })

  it('stays with the Collider’s own at a scale of 0, and the rest of the scene simulates', async () => {
    const fixture = await physicsFixture([FLOOR, { ...table('Table', { position: [5, 2, 0], extra: [RIGID] }), scale: [0, 0, 0] }, crate('Crate', 1)])

    fixture.step(60)

    expect(recordOf(fixture, 'Table')?.body.mass()).toBe(10)
    expect(fixture.game.find('Crate')?.position.y).toBeCloseTo(0.5, 2)
  })
})

describe('the body of several shapes', () => {
  it('is one, for a hull with an extra shape too, which it turns with', async () => {
    const extra = [{ type: 'RigidBody', props: { gravityScale: 0, mass: 2 } }]
    const { game } = await modelledFixture([{ ...modelled('Mace', boxFile([1, 1, 1]), { shape: 'hull', shapes: [{ shape: 'cylinder', radius: 0.1, height: 2, offset: [0, -1.5, 0] }], extra }), rotation: [0, 0, 90] }])
    const { raw } = worldOf(game)

    expect([raw.bodies.len(), raw.colliders.len()]).toEqual([1, 2])
    expect(worldOf(game).recordOf(defined(game.find('Mace')))?.body.mass()).toBeCloseTo(2, 5)
    // Turned a quarter about z, the handle under the head points to +x.
    expect(game.query.ray({ x: 2, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }, 10)?.distance).toBeCloseTo(4.9, 4)
  })

  it('goes whole with its entity', async () => {
    const fixture = await physicsFixture([FLOOR, table('Table')])
    const world = worldOf(fixture.game)
    const handles = defined(recordOf(fixture, 'Table')).shapes.map(({ handle }) => handle)
    expect(handles.map((handle) => world.recordOfCollider(handle)?.entity.name)).toEqual(Array(5).fill('Table'))

    fixture.game.find('Table')?.destroy()
    fixture.step(2)

    expect(handles.map((handle) => world.recordOfCollider(handle))).toEqual(Array(5).fill(undefined))
    expect(world.raw.colliders.len()).toBe(1)
  })
})

describe('a bad list of extra shapes', () => {
  const LEG = { size: [0.2, 1, 0.2] }

  it.each<[string, unknown, RegExp]>([
    ['no list', 'legs', /: shapes needs to be a list\.$/],
    ['null', null, /: shapes needs to be a list\.$/],
    ['a null item', [LEG, null], /: shapes\[1\]: a shape needs to be an object\.$/],
    ['a list as an item', [[1, 1, 1]], /: shapes\[0\]: a shape needs to be an object\.$/],
    ['a mesh', [LEG, LEG, { shape: 'mesh' }], /: shapes\[2\]: an extra shape is one of box, sphere, capsule, cylinder; got "mesh"\.$/],
    ['a negative size', [LEG, { size: [1, -1, 1] }], /: shapes\[1\]: a box needs a size of three positive numbers\.$/],
    ['a size that is no list', [{ size: 5 }], /: shapes\[0\]: a box needs a size of three positive numbers\.$/],
    ['a null size', [{ size: null }], /: shapes\[0\]: a box needs a size of three positive numbers\.$/],
    ['a radius in text', [{ shape: 'sphere', radius: '2' }], /: shapes\[0\]: a sphere needs a positive radius\.$/],
    ['a short capsule', [{ shape: 'capsule', radius: 1 }], /: shapes\[0\]: a capsule needs a height of at least twice its radius\.$/],
    ['a short rotation', [{ rotation: [0, 90] }], /: shapes\[0\]: the rotation needs three finite numbers\.$/],
    ['an offset in text', [{ offset: '0 1 0' }], /: shapes\[0\]: the offset needs three finite numbers\.$/],
  ])('with %s creates no body and warns once, with the place of the bad shape', async (_name, shapes, reason) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const odd: SceneEntityJson = { name: 'Odd', components: [{ type: 'Collider', props: { shapes } }, { type: 'RigidBody' }] }
    const fixture = await physicsFixture([FLOOR, odd])

    fixture.step(2)

    expect(recordOf(fixture, 'Odd')).toBeUndefined()
    expect(worldOf(fixture.game).raw.bodies.len()).toBe(1)
    expect(warn.mock.calls.map(([message]) => String(message))).toEqual([expect.stringMatching(reason)])
  })
})
