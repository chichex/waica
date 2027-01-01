// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { flush } from '../assets/test-helpers.js'
import type { Game } from '../game.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { animatedRig, RIG_URL, rigEntity, rigGame, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { Model } from './model.js'
import { CLIPS, MIX, warnings } from './test-clip-time.js'

// Issue #562, ADR 0094: a second asked while the clips are pending, a rebuilt Model and clipDuration.

use3dTestEnvironment()

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A rig whose model has not loaded yet. */
async function loading(animator: Record<string, unknown> = { initialClip: 'sweep' }): Promise<{ game: Game; animator: Animator; ready: () => Promise<void> }> {
  const game = await rigGame([rigEntity('Rig', animator)], { clips: CLIPS })
  const found = defined(defined(game.find('Rig')).get(Animator))
  expect(found.clipsPending).toBe(true)
  return { game, animator: found, ready: async () => { await game.assets.ready(); step(game, 1) } }
}

/** What is asked while the clips load, and what shows a step after they are there. */
const PENDING = [
  { what: 'holds initialClip at the last second', asks: (a: Animator) => { a.setClipTime(0.2); a.setClipTime(0.5) }, current: 'sweep', time: 0.5, playing: false },
  { what: 'holds the clip asked for', asks: (a: Animator) => { a.play('nod'); a.setClipTime(0.5) }, current: 'nod', time: 0.5, playing: false },
  { what: 'replaces the whole request with another clip', asks: (a: Animator) => { a.play('nod'); a.setClipTime(0.5); a.play('sweep') }, current: 'sweep', time: 1 / 60, playing: true },
  { what: 'lets go on play of the same clip, keeping the second', asks: (a: Animator) => { a.setClipTime(0.5); a.play('sweep') }, current: 'sweep', time: 0.5 + 1 / 60, playing: true },
  { what: 'lets go on null, keeping the second', asks: (a: Animator) => { a.setClipTime(0.5); a.setClipTime(null) }, current: 'sweep', time: 0.5 + 1 / 60, playing: true },
  { what: 'starts at the second of play', asks: (a: Animator) => { a.play('nod', { at: 0.5 }); a.play('nod') }, current: 'nod', time: 0.5 + 1 / 60, playing: true },
]

describe('asked while the clips load (issue #562)', () => {
  it.each(PENDING)('$what', async ({ asks, current, time, playing }) => {
    const { animator, ready } = await loading()

    asks(animator)
    await ready()

    expect(animator.inspectState()).toMatchObject({ current, time: match.closeTo(time, 6), playing })
  })

  it('warns once with no clip asked for', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { animator, ready } = await loading({})

    animator.setClipTime(0.5)
    animator.setClipTime(0.6)
    await ready()

    expect(animator.inspectState()).toMatchObject({ current: null })
    expect(warnings(warn, 'setClipTime needs a clip')).toBe(1)
  })
})

describe('a held clip over a rebuilt Model (issue #562)', () => {
  it('keeps its second and its hold, and moves nothing', async () => {
    const { game, entity, animator } = await animatedRig({ initialClip: 'dash', clips: { dash: { rootMotion: true } } }, { clips: CLIPS })
    step(game, 15)
    animator.setClipTime(0.8)
    step(game, 1)
    const reached = entity.position.toArray()
    expect(reached[2]).toBeCloseTo(1.6, 5)

    defined(entity.get(Model)).src = RIG_URL
    step(game, 1)
    await game.assets.ready()
    await flush()
    step(game, 5)

    expect(animator.inspectState()).toMatchObject({ current: 'dash', time: match.closeTo(0.8, 6), playing: false })
    expect(entity.position.toArray()).toEqual(reached)
  })
})

describe('clipDuration (issue #562)', () => {
  it('is the seconds of a clip by its name: none for a blend, an unknown name or while pending', async () => {
    const { animator, ready } = await loading({ blends: { Mix: MIX }, clips: { nod: { speed: 4 } } })
    expect(animator.clipDuration('sweep')).toBeUndefined()

    await ready()

    expect(['sweep', 'nod', 'Mix', 'gone'].map((name) => animator.clipDuration(name))).toEqual([1, 2, undefined, undefined])
  })
})
