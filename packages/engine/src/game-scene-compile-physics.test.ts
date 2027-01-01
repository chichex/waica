// @vitest-environment happy-dom
// The wait of `game.loadSceneCompiled()` builds the physics world again ahead of the first step (ADR 0070, ADR 0089).
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Collider } from './components/collider.js'
import { Model } from './components/model.js'
import { boxFile, modelledFixture, ShapedModels, solidOf, type ModelledFixture } from './physics-3d/test-model-collider.js'
import { scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { worldOf } from './test-physics-3d.js'

use3dTestEnvironment()

const FILES = [boxFile([40, 1, 40]), boxFile([1, 0.8, 1]), boxFile([0.8, 1, 0.8])]
const LEVEL = [
  solidOf('mesh', { name: 'Ground', position: [0, -0.5, 0], size: [40, 1, 40] }),
  solidOf('hull', { name: 'Low', position: [0.1, 1, 0.1], size: [1, 0.8, 1], extra: [{ type: 'RigidBody' }] }),
  solidOf('hull', { name: 'High', position: [0.4, 2.4, 0], size: [0.8, 1, 0.8], extra: [{ type: 'RigidBody' }] }),
]

const nextBrowserTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** A paused Game with `level` registered and its files held. */
async function holdingLevel(): Promise<ModelledFixture> {
  const models = new ShapedModels()
  for (const file of FILES) models.hold(file)
  const fixture = await modelledFixture([], { models })
  fixture.game.registerSceneCatalog({ scenes: { level: scene3d(LEVEL), empty: scene3d([]) }, registry: fixture.registry })
  return fixture
}

/** The files of the level arrive, the last entity's first. */
async function arrive(models: ShapedModels): Promise<void> {
  for (const file of [...FILES].reverse()) {
    models.release(file)
    await nextBrowserTask()
  }
}

function posesOf({ game }: ModelledFixture): number[][] {
  return worldOf(game).bodiesOf(game.entities).map(({ body }) => {
    const t = body.translation()
    const q = body.rotation()
    return [t.x, t.y, t.z, q.x, q.y, q.z, q.w]
  })
}

/** The poses after 60 steps of the level, loaded with `loadSceneByName`. */
async function plainPoses(): Promise<number[][]> {
  const plain = await holdingLevel()
  plain.game.loadSceneByName('level')
  await arrive(plain.models)
  await plain.game.assets.ready()
  plain.step(60)
  return posesOf(plain)
}

it('orders the world once, in a task before the frame is recorded, and simulates as loadSceneByName does', async () => {
  const expected = await plainPoses()
  const compiled = await holdingLevel()
  const { game } = compiled
  const shown = game.loadSceneCompiled('level')
  const world = worldOf(game)
  const reorder = world.inOrderOf.bind(world)
  let isOrderingTask = false
  const order = vi.spyOn(world, 'inOrderOf').mockImplementation((entities) => {
    isOrderingTask = true
    setTimeout(() => {
      isOrderingTask = false
    }, 0)
    return reorder(entities)
  })
  const recordedWithIt: boolean[] = []
  const sync = game.shadows.sync.bind(game.shadows)
  vi.spyOn(game.shadows, 'sync').mockImplementation((renderer) => {
    recordedWithIt.push(isOrderingTask)
    sync(renderer)
  })

  await arrive(compiled.models)
  await expect(shown).resolves.toBe(true)

  const ordered = worldOf(game)
  expect(order).toHaveBeenCalledTimes(1)
  expect(recordedWithIt).toEqual([false])
  expect(ordered.shuffled).toBe(false)
  compiled.step(60)
  expect(worldOf(game)).toBe(ordered)
  expect(posesOf(compiled)).toEqual(expected)
  expect(expected).toHaveLength(LEVEL.length)
})

it('orders it again at the next step for a body that arrives after the wait', async () => {
  const fixture = await holdingLevel()
  const { game, models } = fixture
  const shown = game.loadSceneCompiled('level')
  await arrive(models)
  await shown
  const ordered = worldOf(game)
  const file = boxFile([0.5, 0.5, 0.5])
  models.hold(file)
  const late = game.spawn('Late')
  late.add(Model, { src: file })
  late.add(Collider, { shape: 'hull' })

  models.release(file)
  await nextBrowserTask()
  await game.assets.ready()

  expect(ordered.shuffled).toBe(true)
  fixture.step(1)
  expect(worldOf(game)).not.toBe(ordered)
})

it('orders nothing once another scene won', async () => {
  const { game, models } = await holdingLevel()
  const order = vi.spyOn(game.physics, 'orderBodies')
  const shown = game.loadSceneCompiled('level')
  for (const file of FILES) models.release(file)
  await game.assets.ready()

  game.loadSceneByName('empty')

  await expect(shown).resolves.toBe(false)
  await nextBrowserTask()
  expect(order).not.toHaveBeenCalled()
})
