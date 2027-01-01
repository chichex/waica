// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import type { Game } from '../game.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { rigEntity, rigGame, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'

// Issue #562, ADR 0094: root motion of a clip whose second the game chooses.

use3dTestEnvironment()

afterEach(() => {
  vi.unstubAllGlobals()
})

/** `dash` travels 2 along +z in 1 s; `strafe` travels 1 along +x every 0.5 s cycle. */
const DASH = new THREE.AnimationClip('dash', 1, [new THREE.VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 0, 2])])
const STRAFE = new THREE.AnimationClip('strafe', 0.5, [new THREE.VectorKeyframeTrack('root.position', [0, 0.5], [0, 0, 0, 1, 0, 0])])
const ROOTED = { clips: { dash: { rootMotion: true }, strafe: { rootMotion: true } } }

async function rooted(animator: Record<string, unknown> = {}): Promise<{ game: Game; animator: Animator; xz: () => number[] }> {
  const game = await rigGame([rigEntity('Rig', { ...ROOTED, ...animator })], { clips: [DASH, STRAFE] })
  await game.assets.ready()
  const entity = defined(game.find('Rig'))
  return { game, animator: defined(entity.get(Animator)), xz: () => [entity.position.x, entity.position.z] }
}

const reached = (x: number, z: number): unknown[] => [match.closeTo(x, 5), match.closeTo(z, 5)]

describe('root travel of a clip the game moves (issue #562)', () => {
  it('travels what the root does between the two seconds, forward and back', async () => {
    const { game, animator, xz } = await rooted({ initialClip: 'dash' })
    step(game, 15)

    animator.setClipTime(0.8)
    step(game, 1)
    expect(xz()).toEqual(reached(0, 1.6))
    step(game, 5)
    animator.setClipTime(0.1)
    step(game, 1)

    expect(xz()).toEqual(reached(0, 0.2))
  })

  it.each([
    { how: '`play` with `at`', place: (animator: Animator) => animator.play('dash', { at: 0.5 }), z: 2 / 60 },
    { how: '`play` and `setClipTime`', place: (animator: Animator) => { animator.play('dash'); animator.setClipTime(0.5) }, z: 0 },
  ])('moves nothing placing a clip as it starts, with $how', async ({ place, z }) => {
    const { game, animator, xz } = await rooted()

    place(animator)
    step(game, 1)

    expect(xz()).toEqual(reached(0, z))
  })
})

describe('root travel over the seam of a loop the game moves (issue #562)', () => {
  it('counts no lap for a loop held at its last second, and from there travels only what it advances', async () => {
    const { game, animator, xz } = await rooted({ initialClip: 'strafe' })
    step(game, 15)

    animator.setClipTime(0.5)
    step(game, 10)
    expect(xz()).toEqual(reached(1, 0))
    animator.setClipTime(null)
    step(game, 6)

    expect(xz()).toEqual(reached(1.2, 0))
  })

  it.each([
    // From 29/60 s back to 0.05: the root goes back that stretch.
    { way: 'back', steps: 29, second: 0.05, x: 2 * (0.05 + 1 / 60) },
    // From 0.1 s to 0.495: forward that stretch, and on over the seam.
    { way: 'forward, across the seam', steps: 6, second: 0.495, x: 0.2 + 2 * (0.495 - 0.1) + 2 / 60 },
  ])('places and lets go in one step, $way', async ({ steps, second, x }) => {
    const { game, animator, xz } = await rooted({ initialClip: 'strafe' })
    step(game, steps)

    animator.setClipTime(second)
    animator.setClipTime(null)
    step(game, 1)

    expect(xz()).toEqual(reached(x, 0))
  })
})
