// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { GltfModelBackend } from '../assets/model-backend.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { md5 } from '../test-md5.js'
import { FLOOR, physicsFixture, worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { RigidBody } from '../components/rigid-body.js'
import { loadRapier } from './rapier-module.js'
import { walker } from './test-character-overlap.js'
import { table } from './test-compound-collider.js'
import { BALL_LINK } from './test-hinges.js'
import { defined } from '../test-support.js'
import { assemblyOf, expectTied, heroOf, KNIGHT, knightFixture } from './test-ragdolls.js'
import { boxFile, modelled, modelledFixture, ShapedModels, solidOf, type ModelledFixture } from './test-model-collider.js'

use3dTestEnvironment()
afterEach(() => vi.unstubAllGlobals())

/** Ten stacks of twenty unit boxes standing on the floor: tall enough to wobble, topple and settle. */
function stackedBoxes(): SceneEntityJson[] {
  const boxes = Array.from({ length: 200 }, (_, index): SceneEntityJson => ({
    name: `Box${index}`,
    position: [(index % 10) * 1.2 - 5.4, 0.5 + Math.floor(index / 10) * 1.05, ((index * 7) % 5) * 0.03],
    components: [{ type: 'Collider' }, { type: 'RigidBody' }],
  }))
  return [FLOOR, ...boxes]
}

/** Every body's translation and rotation, in spawn order, exactly as Rapier holds them. */
function poses(fixture: PhysicsFixture): number[][] {
  return worldOf(fixture.game)
    .bodiesOf(fixture.game.entities)
    .map(({ body }) => {
      const t = body.translation()
      const q = body.rotation()
      return [t.x, t.y, t.z, q.x, q.y, q.z, q.w]
    })
}

/** md5 of every body's translation rounded to 1e-6, in spawn order. */
function positionHash(fixture: PhysicsFixture): string {
  const rounded = (value: number): string => (Math.round(value * 1e6) / 1e6).toFixed(6)
  return md5(
    worldOf(fixture.game)
      .bodiesOf(fixture.game.entities)
      .map(({ body }) => {
        const { x, y, z } = body.translation()
        return `${rounded(x)},${rounded(y)},${rounded(z)}`
      })
      .join(';'),
  )
}

const pieceSize = (index: number): [number, number, number] => [1 + (index % 3) * 0.2, 0.8, 1]
const FILES = [boxFile([40, 1, 40]), ...[0, 1, 2].map((index) => boxFile(pieceSize(index)))]

/** A pile that topples: cylinders and hulls that fall on each other, on a floor that is a mesh. */
const PILE: SceneEntityJson[] = [
  solidOf('hull', { name: 'Early', position: [0.1, 1, 0.1], size: pieceSize(2), extra: [{ type: 'RigidBody' }] }),
  solidOf('mesh', { name: 'Ground', position: [0, -0.5, 0], size: [40, 1, 40] }),
  ...Array.from({ length: 12 }, (_, index) =>
    solidOf(index % 3 === 0 ? 'cylinder' : 'hull', {
      name: `Piece${index}`,
      position: [(index % 4) * 0.4, 2 + index, (index % 3) * 0.3],
      size: pieceSize(index),
      extra: [{ type: 'RigidBody' }],
    }),
  ),
]

/** Bodies of several shapes among the pile: a table that lands on it, a hull with a handle and a walker that pushes through (issue #472). */
const COMPOUND: SceneEntityJson[] = [
  ...PILE,
  { ...table('Table', { position: [0.4, 15, 0.3], extra: [{ type: 'RigidBody', props: { mass: 4 } }] }), rotation: [20, 10, 0] },
  solidOf('hull', { name: 'Mace', position: [-1, 6, 0], size: pieceSize(1), shapes: [{ shape: 'cylinder', radius: 0.1, height: 2, offset: [0, -1, 0], rotation: [10, 0, 5] }], extra: [{ type: 'RigidBody' }] }),
  walker([-4, 0.92, 0.2], { shapes: [{ size: [0.4, 0.4, 0.4], offset: [0.8, 0, 0] }, { shape: 'sphere', offset: [0, 1.2, 0] }] }),
]

/** The poses after 200 steps of a scene, the pile by default, that awaited `ready()`, its files arriving in the order given. */
async function run(arrivals: readonly string[], physics = loadRapier, scene = PILE): Promise<{ fixture: ModelledFixture; ends: number[][] }> {
  const models = new ShapedModels()
  for (const file of FILES) models.hold(file)
  const fixture = await modelledFixture(scene, { models, settle: false, game: { physics } })
  for (const file of arrivals) {
    models.release(file)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await fixture.game.assets.ready()
  const walks = fixture.game.find('Walker')?.get(RigidBody)
  if (walks) walks.desiredVelocity = { x: 2, z: 0 }
  fixture.step(200)
  return { fixture, ends: poses(fixture) }
}

describe('a scene of cylinders, meshes and hulls is deterministic (issue #466, ADR 0070)', () => {
  it('gives the same poses whatever order its files arrive in, before or after Rapier', async () => {
    const late = async (): Promise<Awaited<ReturnType<typeof loadRapier>>> => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return loadRapier()
    }

    const { ends } = await run(FILES)

    expect(ends).toHaveLength(PILE.length)
    expect((await run(FILES)).ends).toEqual(ends)
    expect((await run([...FILES].reverse())).ends).toEqual(ends)
    expect((await run(FILES, late)).ends).toEqual(ends)
  })

  it('gives them again when the scene loads a second time, its files in the cache', async () => {
    const { fixture, ends } = await run(FILES)

    loadScene(fixture.game, scene3d(PILE), fixture.registry)
    fixture.step(200)

    expect(poses(fixture)).toEqual(ends)
  })
})

describe('a scene of bodies of several shapes is deterministic (issue #472, ADR 0072)', () => {
  it('gives the same poses on every run, whatever order its files arrive in', async () => {
    const { fixture, ends } = await run(FILES, loadRapier, COMPOUND)

    expect(ends).toHaveLength(COMPOUND.length)
    // It ran: the table came down and the walker got to the pile.
    expect(fixture.game.find('Table')?.position.y).toBeLessThan(8)
    expect(fixture.game.find('Walker')?.position.x).toBeGreaterThan(-3)
    expect((await run(FILES, loadRapier, COMPOUND)).ends).toEqual(ends)
    expect((await run([...FILES].reverse(), loadRapier, COMPOUND)).ends).toEqual(ends)
  })
})

const HINGED = FILES.map((file, index) => modelled(`Leaf${index}`, file, {
  shape: 'hull', position: [index * 6, 1, 0], extra: [{ type: 'RigidBody', props: { hingeEnabled: true, hingePivot: [-0.5, 0, 0], hingeLimits: true } }],
}))

async function hingeTrace(order: readonly string[]): Promise<number[][]> {
  const models = new ShapedModels()
  for (const file of order) models.hold(file)
  const { game, step } = await modelledFixture(HINGED, { models, settle: false })
  for (const file of order) {
    models.release(file)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await game.assets.ready()
  step(1)
  const world = worldOf(game)
  expect(world.raw.impulseJoints.len()).toBe(HINGED.length)
  for (const { body } of world.bodiesOf(game.entities)) body.applyTorqueImpulse({ x: 0, y: 5, z: 0 }, true)
  return Array.from({ length: 90 }, () => {
    step(1)
    return game.entities.map((entity) => world.hingeStateOf(entity)?.[0] ?? Number.NaN)
  })
}

it('mounts multiple hinges in scene order regardless of hull arrivals', async () => {
  const first = await hingeTrace(FILES)
  expect(first.flat().every(Number.isFinite)).toBe(true)
  expect(Math.max(...first.flat())).toBeGreaterThan(20)
  expect(await hingeTrace(FILES)).toEqual(first)
  expect(await hingeTrace([...FILES].reverse())).toEqual(first)
})

const CHAIN_FILES = [boxFile([0.16, 1, 0.16]), boxFile([0.18, 1, 0.18]), boxFile([0.2, 1, 0.2])]
const CHAIN_SCENE = [
  modelled('Tip', defined(CHAIN_FILES[0]), { shape: 'hull', position: [0, 1.5, 0], extra: [{ ...BALL_LINK, props: { ...BALL_LINK.props, hingeTarget: 'Middle', velocity: [1, 0, 1] } }] }),
  modelled('Middle', defined(CHAIN_FILES[1]), { shape: 'hull', position: [0, 2.5, 0], extra: [{ ...BALL_LINK, props: { ...BALL_LINK.props, hingeTarget: 'Top' } }] }),
  modelled('Top', defined(CHAIN_FILES[2]), { shape: 'hull', position: [0, 3.5, 0], extra: [BALL_LINK] }),
]

async function chainTrace(order: readonly string[]): Promise<number[][][]> {
  const models = new ShapedModels()
  for (const file of order) models.hold(file)
  const fixture = await modelledFixture(CHAIN_SCENE, { models, settle: false })
  for (const file of order) {
    models.release(file)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await fixture.game.assets.ready()
  const trace = Array.from({ length: 90 }, () => {
    fixture.step(1)
    return poses(fixture)
  })
  expect(worldOf(fixture.game).raw.impulseJoints.len()).toBe(CHAIN_SCENE.length)
  return trace
}

it('repeats the chain trace with different hull arrival orders', async () => {
  const first = await chainTrace(CHAIN_FILES)
  expect(first.flat(2).every(Number.isFinite)).toBe(true)
  expect(first[0]).not.toEqual(first[30])
  expect(await chainTrace(CHAIN_FILES)).toEqual(first)
  expect(await chainTrace([...CHAIN_FILES].reverse())).toEqual(first)
})

const RAGDOLL_FLOOR = boxFile([40, 1, 40])
const LANDING = modelled('Ground', RAGDOLL_FLOOR, { shape: 'mesh', position: [0, -0.5, 0] })

async function articulatedTrace(late: boolean) {
  const shapes = new ShapedModels()
  const gltf = new GltfModelBackend()
  if (late) shapes.hold(RAGDOLL_FLOOR)
  const models = { load: (url: string) => url === RAGDOLL_FLOOR ? shapes.load(url) : gltf.load(url) }
  const fixture = await knightFixture([LANDING, KNIGHT], { settle: !late, game: { models } })
  const { game, ragdoll, hero, step } = fixture
  await vi.waitFor(() => expect(heroOf(game).animator.current).toBe('Idle'))
  const before = worldOf(game)
  expect(ragdoll.goLimp()).toBe(true)
  const root = assemblyOf(game).root.record.body
  root.setLinvel({ x: 1, y: 0, z: 0 }, true)
  root.setAngvel({ x: 0.3, y: 1, z: 0 }, true)
  if (late) shapes.release(RAGDOLL_FLOOR)
  await game.assets.ready()
  step(1)
  expect(worldOf(game)).not.toBe(before)
  const trace = Array.from({ length: 24 }, () => {
    step(5)
    expectTied(assemblyOf(game), 0.045)
    return poses(fixture)
  })
  expect(ragdoll.recover()).toBe(true)
  return { trace, at: hero.position.toArray() }
}

it('rebuilds the articulated character before the first step and repeats its recovery trace with late terrain', async () => {
  const ordered = await articulatedTrace(false)
  expect(ordered.trace[0]).not.toEqual(ordered.trace.at(-1))
  expect(await articulatedTrace(false)).toEqual(ordered)
  expect(await articulatedTrace(true)).toEqual(ordered)
})

describe('the simulation is deterministic (CA-11)', () => {
  it('gives two Games loading the same scene bit-identical bodies after 300 steps', async () => {
    const first = await physicsFixture(stackedBoxes())
    const second = await physicsFixture(stackedBoxes())

    first.step(300)
    second.step(300)

    expect(poses(first)).toEqual(poses(second))
    expect(poses(first)).toHaveLength(201)
    // The simulation actually ran: the top box of the first stack fell onto the stack below it.
    expect(first.game.find('Box190')?.position.y).toBeLessThan(0.5 + 19 * 1.05 - 0.5)
  })

  it('reaches the committed position hash on every platform: 200 stacked boxes, 300 steps', async () => {
    const fixture = await physicsFixture(stackedBoxes())

    fixture.step(150)
    const terrain = worldOf(fixture.game).navigationTerrain()
    expect(terrain.supports({ x: 0, z: 0, side: 0.5 })[0]?.y).toBeCloseTo(0, 3)
    fixture.step(150)

    expect(positionHash(fixture)).toBe('f3f6d146e88130818f3548d17ba253bb')
  })
})
