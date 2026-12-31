// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { loadScene, type SceneEntityJson } from '../scene.js'
import { scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { md5 } from '../test-md5.js'
import { FLOOR, physicsFixture, worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { loadRapier } from './rapier-module.js'
import { boxFile, modelledFixture, ShapedModels, solidOf, type ModelledFixture } from './test-model-collider.js'

use3dTestEnvironment()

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

/** The poses after 200 steps of the pile in a scene that awaited `ready()`, its files arriving in the order given. */
async function run(arrivals: readonly string[], physics = loadRapier): Promise<{ fixture: ModelledFixture; ends: number[][] }> {
  const models = new ShapedModels()
  for (const file of FILES) models.hold(file)
  const fixture = await modelledFixture(PILE, { models, settle: false, game: { physics } })
  for (const file of arrivals) {
    models.release(file)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await fixture.game.assets.ready()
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

    fixture.step(300)

    expect(positionHash(fixture)).toBe('f3f6d146e88130818f3548d17ba253bb')
  })
})
