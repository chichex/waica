// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { COMPRESSED_RIG_FILES, stubDecoderWorkers } from '../assets/test-compressed-rigs.js'
import { Collider } from '../components/collider.js'
import type { Game } from '../game.js'
import type { SceneComponentJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { bonesOf, rigGame, step } from '../test-rig.js'
import { defined } from '../test-support.js'

// Issue #477: what reads a glb besides its Model works the same with a compressed one.

use3dTestEnvironment()
afterEach(() => {
  vi.unstubAllGlobals()
})

const COMPRESSED = ['/rig-draco.glb', '/rig-meshopt.glb']

/** A Game whose one entity, `Rig`, draws `src` and has `component`, with its files loaded. */
async function gameOf(src: string, component: SceneComponentJson): Promise<Game> {
  stubDecoderWorkers()
  const game = await rigGame([{ name: 'Rig', components: [{ type: 'Model', props: { src } }, component] }], { files: COMPRESSED_RIG_FILES, components: { Collider } })
  await game.assets.ready()
  return game
}

const near = (values: readonly number[]): unknown[] => values.map((value) => expect.closeTo(value, 3) as unknown)

describe.each(['mesh', 'hull'])('a Collider of shape %s', (shape) => {
  /** How far rays from 5 away travel to the top of the rig, the sole of a leg, a side and the front. */
  const reach = async (src: string): Promise<number[]> => {
    const { query } = await gameOf(src, { type: 'Collider', props: { shape } })
    const rays = [
      [{ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }],
      [{ x: 0.175, y: -5, z: 0 }, { x: 0, y: 1, z: 0 }],
      [{ x: 5, y: 1.35, z: 0 }, { x: -1, y: 0, z: 0 }],
      [{ x: 0, y: 1.35, z: 5 }, { x: 0, y: 0, z: -1 }],
    ] as const
    return rays.map(([origin, direction]) => defined(query.ray(origin, direction, 10), 'a hit').distance)
  }

  it.each(COMPRESSED)('has the bounds of the plain rig with %s', async (src) => {
    const plain = await reach('/rig.glb')

    expect(plain).toEqual(near([3.2, 5, 4.7, 4.85]))
    expect(await reach(src)).toEqual(near(plain))
  })
})

describe('an Animator', () => {
  /** The bones' rotations 0.2 s into the clip, at the top of the swing. */
  const pose = async (src: string): Promise<number[]> => {
    const game = await gameOf(src, { type: 'Animator', props: { initialClip: 'walk' } })
    step(game, 12)
    return bonesOf(defined(game.find('Rig'))).flatMap(({ quaternion }) => quaternion.toArray())
  }

  it.each(COMPRESSED)('plays the same clip on %s', async (src) => {
    const plain = await pose('/rig.glb')

    expect(Math.max(...plain.map((value) => Math.abs(value) % 1))).toBeGreaterThan(0.2)
    expect(await pose(src)).toEqual(near(plain))
  })
})
