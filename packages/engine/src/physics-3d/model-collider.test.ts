// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from '../component.js'
import { Collider } from '../components/collider.js'
import { Model } from '../components/model.js'
import { RigidBody } from '../components/rigid-body.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import type { BodyRecord } from './body-sync.js'
import { entityOf, REST, settled, walker } from './test-character-overlap.js'
import { boxFile, boxMesh, modelled, modelledFixture, ShapedModels, solidOf } from './test-model-collider.js'

// Issue #466, ADR 0070: a Collider whose shape is the glb of the Model beside it.

use3dTestEnvironment()
afterEach(() => {
  vi.restoreAllMocks()
})

const recordOf = (fixture: PhysicsFixture, name: string): BodyRecord | undefined => worldOf(fixture.game).recordOf(defined(fixture.game.find(name)))

const LEVEL = boxFile([40, 1, 40])
const level = (extra = {}): SceneEntityJson => modelled('Level', LEVEL, { shape: 'mesh', position: [0, -0.5, 0], ...extra })

describe('a level whose file arrives after its entity', () => {
  it('has no body until then, and gets it without a call from the game, whatever steps were taken', async () => {
    const models = new ShapedModels()
    models.hold(LEVEL)
    const warn = vi.spyOn(console, 'warn')
    const fixture = await modelledFixture([level()], { models, settle: false })
    await vi.waitFor(() => expect(fixture.game.physics.state).toBe('ready'))
    fixture.step(5)
    expect(recordOf(fixture, 'Level')).toBeUndefined()

    models.release(LEVEL)
    await fixture.game.assets.ready()

    expect(recordOf(fixture, 'Level')?.kind).toBe('fixed')
    expect(warn).not.toHaveBeenCalled()
  })

  it('does not matter that its Collider comes before its Model', async () => {
    const [model, collider] = defined(level().components)
    const models = new ShapedModels()
    models.hold(LEVEL)
    const warn = vi.spyOn(console, 'warn')
    const fixture = await modelledFixture([{ name: 'Level', components: [defined(collider), defined(model)] }], { models, settle: false })
    await vi.waitFor(() => expect(fixture.game.physics.state).toBe('ready'))
    fixture.step(1)

    models.release(LEVEL)
    await fixture.game.assets.ready()

    expect(recordOf(fixture, 'Level')).toBeDefined()
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('a level that is ready before the first step', () => {
  it('holds a character from the first step of a scene that awaits ready()', async () => {
    const fixture = await modelledFixture([level(), walker([0, REST, 0])])

    expect(settled(fixture)[1]).toBeCloseTo(REST, 3)
  })

  it('holds one spawned into a running game whose files were preloaded', async () => {
    const fixture = await modelledFixture([])
    fixture.step(3)
    await fixture.game.assets.preload([LEVEL])

    const floor = fixture.game.spawn('Level')
    floor.position.set(0, -0.5, 0)
    floor.add(Model, { src: LEVEL })
    floor.add(Collider, { shape: 'mesh' })
    const body = fixture.game.spawn('Walker')
    body.position.set(0, REST, 0)
    body.add(Collider, { shape: 'capsule', radius: 0.4, height: 1.8 })
    body.add(RigidBody, { type: 'kinematic' })

    expect(recordOf(fixture, 'Level')).toBeDefined()
    fixture.step(1)
    expect(entityOf(fixture).position.y).toBeCloseTo(REST, 3)
  })
})

const [FAR, NEAR] = [boxFile([1, 2, 1]), boxFile([1, 3, 1])]
const PAIR = [modelled('First', FAR, { shape: 'mesh', position: [5, 0, 0] }), modelled('Second', NEAR, { shape: 'hull', position: [-5, 0, 0] })]

describe('files that arrive in any order', () => {
  it('each gives its Collider its body, without waiting for the ones before', async () => {
    const models = new ShapedModels()
    models.hold(FAR)
    const fixture = await modelledFixture(PAIR, { models, settle: false })
    await vi.waitFor(() => expect(recordOf(fixture, 'Second')).toBeDefined())
    fixture.step(3)
    expect(recordOf(fixture, 'First')).toBeUndefined()

    models.release(FAR)
    await fixture.game.assets.ready()

    expect(recordOf(fixture, 'First')).toBeDefined()
  })

  it('one that fails warns once and stops neither the others nor the simulation', async () => {
    const models = new ShapedModels()
    models.failUrl(FAR)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fixture = await modelledFixture(PAIR, { models })

    fixture.step(5)

    expect(recordOf(fixture, 'First')).toBeUndefined()
    expect(recordOf(fixture, 'Second')).toBeDefined()
    const said = warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes('Collider'))
    expect(said).toEqual([expect.stringMatching(/"First" creates no body: the file of its Model failed to load/)])
  })
})

/** Moves, turns and grows its entity on its first update, as a script may. */
class Shove extends Component {
  static override componentName = 'Shove'
  private done = false
  override onUpdate(): void {
    if (this.done) return
    this.done = true
    this.entity.position.x += 3
    this.entity.node.rotation.y = 1
    this.entity.scale.setScalar(2)
  }
}

describe('a scene built in order before its first step', () => {
  it('has each body as it was created, like one loaded from the cache, though a script moves its entity before the first step', async () => {
    const [shove, rigid] = [{ type: 'Shove' }, { type: 'RigidBody' }]
    const size: [number, number, number] = [1, 1, 1]
    const scene = [...PAIR, solidOf('box', { name: 'Wall', position: [0, 0, 0], size, extra: [shove] }), solidOf('box', { name: 'Crate', position: [0, 0, 5], size, extra: [rigid, shove] })]
    const models = new ShapedModels()
    models.hold(NEAR)
    const fixture = await modelledFixture(scene, { models, settle: false, components: { Shove } })
    await vi.waitFor(() => expect(recordOf(fixture, 'First')).toBeDefined())
    models.release(NEAR)
    await fixture.game.assets.ready()
    const built = () => ['Wall', 'Crate'].map((name) => {
      const { body, shape } = defined(recordOf(fixture, name))
      return [body.translation(), body.rotation(), shape.halfExtents()]
    })

    fixture.step(1)
    const late = built()
    loadScene(fixture.game, scene3d(scene), fixture.registry)
    fixture.step(1)

    expect(late).toEqual(built())
    expect(late[0]?.[0]).toEqual({ x: 0, y: 0, z: 0 })
  })

  it('is not built again when every file was in the cache, whatever the order of the components', async () => {
    const fixture = await modelledFixture([])
    await fixture.game.assets.preload([LEVEL])
    const [model, collider] = defined(level().components)
    loadScene(fixture.game, scene3d([{ name: 'Level', components: [defined(collider), defined(model)] }]), fixture.registry)
    const world = worldOf(fixture.game)
    expect(recordOf(fixture, 'Level')).toBeDefined()

    fixture.step(1)

    // Not `toBe(world)`: its failure would print both worlds.
    expect(worldOf(fixture.game) === world).toBe(true)
  })
})

describe('a scene whose bodies came as their files did', () => {
  it('keeps what the game asked of a body before the first step', async () => {
    const models = new ShapedModels()
    models.hold(NEAR)
    const crate = solidOf('box', { name: 'Crate', position: [0, 0, 0], size: [1, 1, 1], extra: [{ type: 'RigidBody' }] })
    const fixture = await modelledFixture([...PAIR, crate, walker([0, 0, 5], {}, { gravityScale: 0 })], { models, settle: false, simulation: { gravity: [0, 0, 0] } })
    await vi.waitFor(() => expect(recordOf(fixture, 'Crate')).toBeDefined())
    defined(fixture.game.find('Crate')?.get(RigidBody)).applyImpulse({ x: 3, y: 0, z: 0 })
    defined(entityOf(fixture).get(RigidBody)).displace({ x: 0.25, z: 0 })

    models.release(NEAR)
    await fixture.game.assets.ready()
    fixture.step(1)

    expect(fixture.game.find('Crate')?.position.x).toBeCloseTo(3 / 60, 5)
    expect(entityOf(fixture).position.x).toBeCloseTo(0.25, 5)
  })
})

describe('a hull that moves', () => {
  const crate = (name: string, shape: 'box' | 'hull', x: number): SceneEntityJson => solidOf(shape, { name, position: [x, 3, 0], size: [1, 1, 1], extra: [{ type: 'RigidBody' }] })

  it('falls and rests like the box it is', async () => {
    const fixture = await modelledFixture([FLOOR, crate('Hull', 'hull', 0)])

    fixture.step(180)

    expect(fixture.game.find('Hull')?.position.y).toBeCloseTo(0.5, 2)
    expect(recordOf(fixture, 'Hull')?.body.isSleeping()).toBe(true)
  })

  it('flies off when it is pushed on the frame it is spawned, like a box, even while an earlier level still loads', async () => {
    const models = new ShapedModels()
    const fixture = await modelledFixture([], { models })
    await fixture.game.assets.preload([boxFile([1, 1, 1])])
    models.hold(LEVEL)
    fixture.game.spawn('Level').add(Model, { src: LEVEL })
    fixture.game.find('Level')?.add(Collider, { shape: 'mesh' })
    const thrown = (['box', 'hull'] as const).map((shape, index) => {
      const entity = fixture.game.spawn(shape)
      entity.position.set(0, 5, index * 5)
      entity.add(Model, { src: boxFile([1, 1, 1]) })
      entity.add(Collider, { shape })
      entity.add(RigidBody).applyImpulse({ x: 2, y: 4, z: 0 })
      return entity
    })

    fixture.step(20)

    const [box, hull] = thrown.map(({ position }) => position)
    expect(defined(box).x).toBeGreaterThan(0.5)
    expect(defined(hull).x).toBeCloseTo(defined(box).x, 4)
    expect(defined(hull).y).toBeCloseTo(defined(box).y, 4)
  })
})

describe('a hull that is moved by code', () => {
  it.each([
    ['at its feet', [0, 0.9, 0]],
    ['outside of it', [3, 0.9, 0]],
  ] as const)('walks and gets out of a wall as a box does when its file has the origin %s', async (_name, centre) => {
    const size: [number, number, number] = [0.8, 1.8, 0.8]
    const run = async (body: SceneEntityJson): Promise<number[][]> => {
      const models = new ShapedModels({ '/body.glb': () => [boxMesh(size, [...centre])] })
      const wall = solidOf('box', { name: 'Wall', position: [1.5, 1.5, 0], size: [1, 3, 8] })
      const fixture = await modelledFixture([FLOOR, wall, body], { models })
      const at = (): number[] => entityOf(fixture).position.toArray()
      fixture.step(5)
      const out = at()
      defined(entityOf(fixture).get(RigidBody)).desiredVelocity = { x: -3, z: 1 }
      fixture.step(30)
      return [out, at()]
    }
    const position: [number, number, number] = [0.65 - centre[0], REST - centre[1], 0]
    const rigid = { type: 'RigidBody', props: { type: 'kinematic' } }
    const box: SceneEntityJson = { name: 'Walker', position, components: [{ type: 'Collider', props: { size, offset: [...centre] } }, rigid] }

    const [asHull, asBox] = [await run(modelled('Walker', '/body.glb', { shape: 'hull', position, extra: [rigid] })), await run(box)]

    expect(defined(asBox[0])[0]).toBeLessThan(0.61 - centre[0])
    asHull.flat().forEach((value, index) => expect(value).toBeCloseTo(defined(asBox.flat()[index]), 2))
  })
})

describe('a Collider turned off while its shape is a file (issue #573)', () => {
  const levelOf = (fixture: PhysicsFixture): Collider => defined(fixture.game.find('Level')?.get(Collider))

  it.each(['hull', 'mesh'] as const)('gets no %s body when the file arrives or changes, until it is turned on', async (shape) => {
    const models = new ShapedModels()
    models.hold(LEVEL)
    const fixture = await modelledFixture([modelled('Level', LEVEL, { shape })], { models, settle: false })
    await vi.waitFor(() => expect(fixture.game.physics.state).toBe('ready'))
    levelOf(fixture).enabled = false

    models.release(LEVEL)
    await fixture.game.assets.ready()
    expect(recordOf(fixture, 'Level')).toBeUndefined()
    defined(fixture.game.find('Level')?.get(Model)).src = boxFile([1, 1, 1])
    await fixture.game.assets.ready()
    fixture.step(1)
    expect(recordOf(fixture, 'Level')).toBeUndefined()

    levelOf(fixture).enabled = true

    expect(recordOf(fixture, 'Level')).toBeDefined()
  })

  it('appears at rest when a dynamic hull was turned on while its file still loaded', async () => {
    const models = new ShapedModels()
    models.hold(NEAR)
    const crate = modelled('Crate', NEAR, { shape: 'hull', enabled: false, extra: [{ type: 'RigidBody', props: { velocity: [3, 0, 0] } }] })
    const fixture = await modelledFixture([crate], { models, settle: false, simulation: { gravity: [0, 0, 0] } })
    await vi.waitFor(() => expect(fixture.game.physics.state).toBe('ready'))
    defined(fixture.game.find('Crate')?.get(Collider)).enabled = true
    fixture.step(3)
    expect(recordOf(fixture, 'Crate')).toBeUndefined()

    models.release(NEAR)
    await fixture.game.assets.ready()
    fixture.step(30)

    expect(recordOf(fixture, 'Crate')?.kind).toBe('dynamic')
    expect(fixture.game.find('Crate')?.position.x).toBe(0)
  })
})

describe('where the shape is', () => {
  it.each(['cylinder', 'mesh', 'hull'] as const)('a %s follows the scale, a mirrored one included, and the offset', async (shape) => {
    const entity = solidOf(shape, { name: 'Solid', position: [0, 0, 0], size: [2, 1, 2], offset: [1, 2, 0] })
    const fixture = await modelledFixture([{ ...entity, scale: [-2, 3, 2] }])
    const { query } = fixture.game

    // Twice as wide and three times as tall, its centre at (-2, 6, 0).
    expect(query.ray({ x: -2, y: 20, z: 0 }, { x: 0, y: -1, z: 0 }, 50)?.distance).toBeCloseTo(20 - 7.5, 3)
    expect(query.ray({ x: 10, y: 6, z: 0 }, { x: -1, y: 0, z: 0 }, 50)?.distance).toBeCloseTo(10, 3)
    expect(query.ray({ x: -20, y: 6, z: 0 }, { x: 1, y: 0, z: 0 }, 50)?.distance).toBeCloseTo(16, 3)
    expect(query.ray({ x: -2, y: 6, z: -20 }, { x: 0, y: 0, z: 1 }, 50)?.distance).toBeCloseTo(18, 3)
  })

  it('a mesh holds what stands on it in a mirrored entity too', async () => {
    const crate = solidOf('box', { name: 'Crate', position: [0, 1, 0], size: [1, 1, 1], extra: [{ type: 'RigidBody' }] })
    const fixture = await modelledFixture([{ ...level(), scale: [-1, 1, 1] }, crate])

    fixture.step(120)

    expect(fixture.game.find('Crate')?.position.y).toBeCloseTo(0.5, 2)
  })
})

it('a ball rolls along a cylinder and falls off it', async () => {
  const drum = solidOf('cylinder', { name: 'Drum', position: [0, 1, 0], size: [4, 2, 4] })
  const ball: SceneEntityJson = {
    name: 'Ball',
    position: [0, 2.5, 0],
    components: [{ type: 'Collider', props: { shape: 'sphere', radius: 0.5 } }, { type: 'RigidBody', props: { velocity: [1.5, 0, 0] } }],
  }
  const fixture = await modelledFixture([FLOOR, drum, ball])
  const { position } = defined(fixture.game.find('Ball'))

  fixture.step(40)
  expect(position.y).toBeCloseTo(2.5, 2)
  expect(position.x).toBeGreaterThan(0.5)

  fixture.step(140)
  expect(position.x).toBeGreaterThan(2)
  expect(position.y).toBeCloseTo(0.5, 2)
})

