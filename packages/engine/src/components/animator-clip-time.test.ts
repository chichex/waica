// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { installDirectionalAnimation } from '../animation/directional.js'
import { flush } from '../assets/test-helpers.js'
import { Component } from '../component.js'
import type { Entity } from '../entity.js'
import type { Game } from '../game.js'
import type { SceneEntityJson } from '../scene.js'
import { StateMachine } from '../state/state-machine.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { animatedRig, bonesOf, RIG_URL, rigEntity, rigGame, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { Model } from './model.js'
import { CLIPS, Compass, MIX, warnings } from './test-clip-time.js'

// Issue #562, ADR 0094: the game chooses the second that the clip of an Animator shows.

use3dTestEnvironment()

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  installDirectionalAnimation(null)
})

const degreesOf = (entity: Entity): number => THREE.MathUtils.radToDeg(2 * Math.asin(defined(bonesOf(entity)[1]).quaternion.x))

const weightOf = (animator: Animator): number => Object.values(animator.inspectState().weights).reduce((sum, weight) => sum + weight, 0)

const timeOf = (animator: Animator): number => animator.inspectState().time

const sweeping = (animator: Record<string, unknown> = {}) => animatedRig({ initialClip: 'sweep', ...animator }, { clips: CLIPS })

/** Asks for `second` after its Animator has stepped, once. */
class Late extends Component {
  static override componentName = 'Late'
  static override updateAfter: readonly string[] = ['Animator']
  second: number | undefined
  override onUpdate(): void {
    if (this.second === undefined) return
    this.entity.get(Animator)?.setClipTime(this.second)
    this.second = undefined
  }
}

/** A rig Game, not yet loaded, with a StateMachine of the given props beside the Animator. */
async function machineGame(states: Record<string, unknown>, extra: SceneEntityJson['components'] = []): Promise<{ game: Game; animator: Animator; machine: StateMachine; entity: Entity }> {
  const hero = rigEntity('Hero')
  const machine = { type: 'StateMachine', props: { initial: 'rest', states: { rest: { clip: 'idle' }, ...states } } }
  const game = await rigGame([{ ...hero, components: [...defined(hero.components), machine, ...defined(extra)] }], { clips: CLIPS, components: { Compass } })
  await game.assets.ready()
  const entity = defined(game.find('Hero'))
  return { game, entity, animator: defined(entity.get(Animator)), machine: defined(entity.get(StateMachine)) }
}

/** Builds the Model again, and waits for the Animator to build over it. */
async function rebuild(game: Game, entity: Entity): Promise<void> {
  defined(entity.get(Model)).src = RIG_URL
  step(game, 1)
  await game.assets.ready()
  await flush()
}

describe('a second the game chooses (issue #562)', () => {
  it('is in the pose, clipProgress and the snapshot of that same step, and stays there', async () => {
    const { game, entity, animator } = await sweeping()
    step(game, 6)

    animator.setClipTime(0.5)
    step(game, 1)

    expect(degreesOf(entity)).toBeCloseTo(45, 3)
    expect(animator.clipProgress).toBeCloseTo(0.5, 6)
    expect(animator.inspectState()).toMatchObject({ current: 'sweep', time: 0.5, playing: false })
    step(game, 30)
    expect(degreesOf(entity)).toBeCloseTo(45, 3)
    expect(timeOf(animator)).toBe(0.5)
  })

  it('shows in the next step when given after the Animator updated', async () => {
    const hero = rigEntity('Hero', { initialClip: 'sweep' })
    const game = await rigGame([{ ...hero, components: [...defined(hero.components), { type: 'Late' }] }], { clips: CLIPS, components: { Late } })
    await game.assets.ready()
    const entity = defined(game.find('Hero'))
    step(game, 6)

    defined(entity.get(Late)).second = 0.5
    step(game, 1)
    expect(degreesOf(entity)).toBeCloseTo(90 * 7 / 60, 3)
    step(game, 1)
    expect(degreesOf(entity)).toBeCloseTo(45, 3)
  })

  it('is brought to the start or the end of the clip, in a loop too', async () => {
    const { game, entity, animator } = await sweeping()

    animator.setClipTime(-3)
    step(game, 1)
    expect(timeOf(animator)).toBe(0)
    animator.setClipTime(7)
    step(game, 5)

    expect(timeOf(animator)).toBe(1)
    expect(degreesOf(entity)).toBeCloseTo(90, 3)
  })
})

describe('a second that is refused (issue #562)', () => {
  it('that is not a finite number warns once and changes nothing, and `play` starts the clip at 0 with it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, animator } = await sweeping({ fade: 0 })
    step(game, 6)

    // Plain JavaScript can pass what the type does not allow.
    animator.setClipTime(undefined as unknown as number)
    expect(warnings(warn, 'setClipTime needs a finite number')).toBe(1)
    animator.setClipTime(Number.NaN)
    animator.setClipTime(Number.POSITIVE_INFINITY)
    step(game, 1)
    expect(timeOf(animator)).toBeCloseTo(7 / 60, 6)
    animator.play('nod', { at: Number.NaN })
    expect([animator.current, animator.clipProgress]).toEqual(['nod', 0])
    animator.play('sweep', { at: Number.POSITIVE_INFINITY })

    expect([animator.current, animator.clipProgress]).toEqual(['sweep', 0])
    expect(warnings(warn, 'setClipTime needs a finite number')).toBe(1)
    expect(warnings(warn, 'play needs a finite number')).toBe(1)
  })

  it('asked on a blend warns once and changes nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, animator } = await sweeping({ fade: 0, blends: { Mix: MIX } })

    animator.play('Mix', { at: 0.5 })
    step(game, 1)
    animator.setClipTime(0.3)
    animator.setClipTime(null)
    step(game, 1)

    expect(animator.inspectState()).toMatchObject({ current: 'Mix', time: match.closeTo(2 / 60, 6), playing: true })
    expect(warnings(warn, 'is a blend')).toBe(1)
  })

  it('with no clip playing nor asked for warns once and changes nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, animator } = await animatedRig({}, { clips: CLIPS })

    animator.setClipTime(0.5)
    animator.setClipTime(null)
    step(game, 2)

    expect(animator.inspectState()).toMatchObject({ current: null, time: 0, weights: {} })
    expect(warnings(warn, 'setClipTime needs a clip')).toBe(1)
  })
})

describe('a clip started at a second (issue #562)', () => {
  it('fades in from there and advances by itself', async () => {
    const { game, animator } = await sweeping({ fade: 0.5 })
    step(game, 6)

    animator.play('nod', { at: 0.4 })
    step(game, 12)

    expect(animator.inspectState()).toMatchObject({ current: 'nod', time: match.closeTo(0.6, 6), playing: true })
    expect(animator.inspectState().weights.nod).toBeCloseTo(12 / 30, 6)
  })

  it('keeps weights that add up to 1 into a held clip and out of it, with a layer on top', async () => {
    const { game, animator } = await sweeping({ fade: 0.25, layers: { leg: { bones: ['leg.R'] } } })
    step(game, 6)
    animator.playLayer('leg', 'jump')
    // Leaves a fade open for the first ask, which enters a clip and holds it in one step.
    animator.play('nod')
    step(game, 5)
    const asks = [
      () => { animator.play('walk'); animator.setClipTime(0.2) },
      () => animator.play('nod', { at: 0.4 }),
      () => animator.setClipTime(0.6),
      () => animator.play('sweep'),
    ]

    for (const ask of asks) {
      ask()
      for (let frame = 0; frame < 20; frame += 1) {
        step(game, 1)
        expect(weightOf(animator)).toBeCloseTo(1, 6)
      }
    }
    expect(animator.inspectState().layers?.leg?.current).toBe('jump')
  })

})

describe('`play` with `at` on a clip that is there (issue #562)', () => {
  it('does not jump when it already sounds, fading in or out', async () => {
    const { game, animator } = await sweeping({ fade: 0.5 })
    step(game, 6)

    animator.play('sweep', { at: 0.8 })
    step(game, 1)
    expect(timeOf(animator)).toBeCloseTo(7 / 60, 6)
    animator.play('nod')
    step(game, 6)
    animator.play('sweep', { at: 0.8 })
    step(game, 1)

    expect(timeOf(animator)).toBeCloseTo(14 / 60, 6)
  })

  it('is placed too when it started and took no step yet', async () => {
    const { animator } = await sweeping()

    animator.play('nod')
    animator.play('nod', { at: 1 })

    expect(animator.clipProgress).toBeCloseTo(0.5, 6)
  })

  it('takes the step of the cycle from walk to run in the onEnter of a state', async () => {
    const { game, animator, machine } = await machineGame({ walk: { clip: 'sweep' }, run: { clip: 'nod' } })
    let phase = 0
    machine.on('walk', { onExit: () => { phase = animator.clipProgress } })
    machine.on('run', { onEnter: () => animator.play('nod', { at: phase * defined(animator.clipDuration('nod')) }) })
    machine.goto('walk')
    step(game, 30)

    machine.goto('run')

    expect(animator.clipProgress).toBeCloseTo(0.5, 6)
    step(game, 1)
    expect(timeOf(animator)).toBeCloseTo(1 + 1 / 60, 6)
  })
})

describe('a clip the game holds (issue #562)', () => {
  it('never finishes, and goes on from where it is once given back', async () => {
    const { game, animator } = await sweeping({ clips: { sweep: { loop: false } } })
    step(game, 6)

    animator.setClipTime(1)
    step(game, 90)
    expect([animator.clipFinished, animator.clipProgress]).toEqual([false, 1])
    animator.setClipTime(null)
    step(game, 1)
    expect(animator.clipFinished).toBe(true)

    animator.setClipTime(0.5)
    step(game, 1)
    expect(animator.clipFinished).toBe(false)
    animator.play('sweep')
    step(game, 6)
    expect(timeOf(animator)).toBeCloseTo(0.6, 6)
    step(game, 30)
    expect(animator.clipFinished).toBe(true)
  })

  it('goes on from the second asked when let go in the same step, before it showed', async () => {
    const { game, animator } = await sweeping()
    step(game, 30)

    animator.setClipTime(0.2)
    animator.setClipTime(null)
    step(game, 1)

    expect(animator.inspectState()).toMatchObject({ time: match.closeTo(0.2 + 1 / 60, 6), playing: true })
  })

})

describe('a clip held under a StateMachine (issue #562)', () => {
  it('keeps a state that leaves on clip:end waiting', async () => {
    const { game, entity, animator, machine } = await machineGame(
      { swing: { clip: 'sweep', transitions: [{ on: 'clip:end', to: 'rest' }] } },
    )
    animator.clips = { sweep: { loop: false } }
    await rebuild(game, entity)
    machine.on('swing', { onEnter: () => animator.setClipTime(1) })
    machine.goto('swing')

    step(game, 90)
    expect(machine.current).toBe('swing')
    animator.setClipTime(null)
    step(game, 3)

    expect(machine.current).toBe('rest')
  })

  it('stays held when a turn resolves to the same clip', async () => {
    installDirectionalAnimation({ directions: ['e', 'w'], fallbacks: {}, contract: { required: ['sweep'], fallbacks: {} } })
    const { game, entity, animator, machine } = await machineGame({ walk: { clip: 'sweep' } }, [{ type: 'Compass' }])
    machine.goto('walk')
    step(game, 3)
    animator.setClipTime(0.5)
    step(game, 1)

    defined(entity.get(Compass)).heading = 'w'
    step(game, 5)

    expect(animator.inspectState()).toMatchObject({ current: 'sweep', time: 0.5, playing: false })
  })
})

