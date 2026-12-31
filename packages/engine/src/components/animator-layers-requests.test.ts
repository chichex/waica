// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { Game } from '../game.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { animatorOf, bodies, LEGS, loadingBodies, MOVES_URL, poseOf, rebuildModel, TORSO } from '../test-layered-body.js'
import { step } from '../test-rig.js'
import { defined } from '../test-support.js'
import type { AnimatorLayerState } from './animator-state.js'

// Issues #460 and #465, ADR 0068 and ADR 0073: what the game asked of a layer,
// and what an Animator does with a layer, a bone or a clip that is not there.

use3dTestEnvironment()

const ARMS = { bones: ['spine.01'], clip: 'block' }
const SILENT: AnimatorLayerState = { current: null, weights: {} }
const BLOCKING: AnimatorLayerState = { current: 'block', weights: { block: 1 } }

const armsOf = (game: Game, name = 'Hero'): AnimatorLayerState => defined(defined(animatorOf(game, name).inspectState().layers).arms)

describe('the last request of a layer (issue #460)', () => {
  it('is the scene’s clip until the game asks for something, at full weight from the first step', async () => {
    const layers = { arms: ARMS }
    const game = await loadingBodies({ Scene: { layers }, Asked: { layers }, Stopped: { layers } })
    animatorOf(game, 'Asked').playLayer('arms', 'wave')
    animatorOf(game, 'Stopped').stopLayer('arms')
    await game.assets.ready()
    step(game, 1)

    expect(armsOf(game, 'Scene')).toEqual(BLOCKING)
    expect(armsOf(game, 'Asked')).toEqual({ current: 'wave', weights: { wave: 1 } })
    expect(armsOf(game, 'Stopped')).toEqual(SILENT)
  })

  it('holds when the Model is built again: a stopped layer stays silent and a playing one plays on', async () => {
    const layers = { arms: ARMS }
    const game = await bodies({ Hero: { layers }, Player: { layers: { arms: { bones: ['spine.01'] } } } })
    animatorOf(game, 'Hero').stopLayer('arms')
    animatorOf(game, 'Player').playLayer('arms', 'block')
    step(game, 20)
    await rebuildModel(game, 'Hero')
    await rebuildModel(game, 'Player')
    step(game, 1)

    expect(armsOf(game)).toEqual(SILENT)
    expect(armsOf(game, 'Player')).toEqual(BLOCKING)
  })

  it('plays once a game that loaded paused goes on', async () => {
    const game = await loadingBodies({ Hero: { initialClip: 'walk', layers: { arms: ARMS } } })
    game.simulate = false
    await game.assets.ready()
    step(game, 3)
    game.simulate = true
    step(game, 1)

    expect(armsOf(game)).toEqual(BLOCKING)
  })
})

describe('a one-shot of a layer that ended (issue #465)', () => {
  it.each([
    ['the game asked for', undefined],
    ['the scene plays from the start', 'strike'],
  ])('is not played again by a Model that is built again: the one %s', async (_case, clip) => {
    const game = await bodies({ Hero: { initialClip: 'stand', clips: { strike: { loop: false } }, layers: { arms: { bones: ['spine.01'], clip } } } })
    const hero = animatorOf(game, 'Hero')
    if (clip === undefined) hero.playLayer('arms', 'strike')
    // 0.25 s are 15 steps, and the fade back 9 more.
    step(game, 30)
    await rebuildModel(game, 'Hero')
    step(game, 1)

    expect(armsOf(game)).toEqual(SILENT)
    expect(hero.layerFinished('arms')).toBe(true)
    hero.playLayer('arms', 'strike')
    expect(hero.layerFinished('arms')).toBe(false)
    expect(armsOf(game).current).toBe('strike')
  })
})

describe('the weight of an additive layer (issue #465)', () => {
  const layers = { arms: { mode: 'additive', clip: 'block', reference: 'stand' } }

  it('is 1 until the game sets it, before its file loads too, and then holds through a stop, another clip and a Model built again', async () => {
    const game = await loadingBodies({ Hero: { initialClip: 'walk', fade: 0, layers }, Scene: { initialClip: 'walk', layers } })
    const hero = animatorOf(game, 'Hero')
    hero.setLayerWeight('arms', 0.25)
    await game.assets.ready()
    step(game, 1)
    const additive = { mode: 'additive', weight: 0.25 }
    expect(armsOf(game, 'Scene')).toEqual({ ...BLOCKING, ...additive, weight: 1 })
    expect(armsOf(game)).toEqual({ ...BLOCKING, ...additive })
    hero.stopLayer('arms')
    step(game, 1)
    expect(armsOf(game)).toEqual({ ...SILENT, ...additive })
    hero.playLayer('arms', 'wave')
    await rebuildModel(game, 'Hero')
    step(game, 1)

    expect(armsOf(game)).toEqual({ current: 'wave', weights: { wave: 1 }, ...additive })
  })

  it('stays as it was, with one warning for each, for a layer that is not there, one that replaces and a value that is not a finite number', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await bodies({ Hero: { layers: { ...layers, legs: { bones: ['leg.l'], clip: 'block' } } } })
    const hero = animatorOf(game, 'Hero')
    hero.setLayerWeight('arms', 0.5)
    for (let time = 0; time < 2; time += 1) {
      for (const layer of ['nope', 'legs']) hero.setLayerWeight(layer, 0)
      for (const weight of [Number.NaN, Number.POSITIVE_INFINITY]) hero.setLayerWeight('arms', weight)
    }
    step(game, 1)

    expect(messages(warn)).toEqual(['no layer "nope"', 'layer "legs" is not one that plays as additive, and only those have a weight to set', 'setLayerWeight("arms") needs a finite number; ignored'])
    expect(hero.inspectState().layers).toEqual({ arms: { ...BLOCKING, mode: 'additive', weight: 0.5 }, legs: BLOCKING })
  })
})

describe('layers in the editor’s edit mode (issue #460)', () => {
  it('stay out of the preview, which shows the base alone', async () => {
    const game = await loadingBodies({ Hero: { initialClip: 'walk', layers: { arms: ARMS } }, Plain: { initialClip: 'walk' } })
    game.simulate = false
    game.editing = true
    await game.assets.ready()
    for (let frame = 0; frame < 10; frame += 1) for (const name of ['Hero', 'Plain']) animatorOf(game, name).previewStep(1 / 60)

    expect(poseOf(game, 'Hero', TORSO)).toEqual(poseOf(game, 'Plain', TORSO))
    expect(animatorOf(game, 'Hero').inspectState()).not.toHaveProperty('layers')
  })
})

/** What warned, without the entity's name. */
const messages = (warn: { mock: { calls: readonly (readonly unknown[])[] } }): string[] => warn.mock.calls.map(([message]) => String(message).replace('[waica] "Hero": ', ''))

describe('layers that are not layers (issues #460 and #465)', () => {
  const NOT_OBJECT = 'layers must be an object of layers by name; none plays'
  const NOT_LAYER = 'layer "arms" does not play: its bones must be a list with at least one bone name, which only an additive layer may leave out; its mode, if any, "additive"; and its clip and an additive one\'s reference, if any, clip names'

  it.each([
    ['a text', 'arms', NOT_OBJECT],
    ['a null layer', { arms: null }, NOT_LAYER],
    ['bones that are not a list', { arms: { bones: 'spine.01' } }, NOT_LAYER],
    ['a bone that is not a name', { arms: { bones: ['spine.01', 5] } }, NOT_LAYER],
    ['no bones', { arms: { bones: [] } }, NOT_LAYER],
    ['a clip that is not a name', { arms: { bones: ['spine.01'], clip: 5 } }, NOT_LAYER],
    ['a mode there is not', { arms: { ...ARMS, mode: 'Additive' } }, NOT_LAYER],
    ['an additive one with a reference that is not a name', { arms: { mode: 'additive', clip: 'block', reference: 5 } }, NOT_LAYER],
    ['an additive one with an empty list of bones', { arms: { mode: 'additive', clip: 'block', bones: [] } }, NOT_LAYER],
    ['an additive one with bones that are not a list', { arms: { mode: 'additive', clip: 'block', bones: null } }, NOT_LAYER],
  ])('warns once about %s and plays the base and the other layers', async (_case, layers, message) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const others = typeof layers === 'object' ? { leg: { bones: ['leg.l'], clip: 'block' } } : {}
    const game = await bodies({ Hero: { initialClip: 'walk', layers: typeof layers === 'object' ? { ...layers, ...others } : layers }, Plain: { initialClip: 'walk' } })
    step(game, 10)
    expect(poseOf(game, 'Hero', TORSO)).toEqual(poseOf(game, 'Plain', TORSO))
    await rebuildModel(game, 'Hero')

    expect(messages(warn)).toEqual([message])
    expect(Object.keys(animatorOf(game, 'Hero').inspectState().layers ?? {})).toEqual(Object.keys(others))
  })
})

describe('the reference of a layer that replaces (issue #465)', () => {
  it('is not read: it plays as without it, and nothing warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await bodies({ Hero: { initialClip: 'walk', layers: { arms: { ...ARMS, reference: 5 } } } })
    step(game, 1)

    expect(armsOf(game)).toEqual(BLOCKING)
    expect(messages(warn)).toEqual([])
  })
})

describe('a clip that does not exist, asked for while the files load (issue #460)', () => {
  it('leaves the layer on the scene’s clip, or on the one it was playing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await loadingBodies({ Hero: { layers: { arms: ARMS } } })
    const hero = animatorOf(game, 'Hero')
    hero.playLayer('arms', 'nope')
    await game.assets.ready()
    step(game, 1)
    expect(armsOf(game)).toEqual(BLOCKING)
    hero.playLayer('arms', 'wave')
    step(game, 20)
    hero.animationFiles = [MOVES_URL]
    hero.playLayer('arms', 'gone')
    step(game, 1)
    await game.assets.ready()
    step(game, 1)

    // The file's own clip is there, so the Animator did build again.
    expect(hero.clipNames).toContain('salute')
    expect(armsOf(game)).toEqual({ current: 'wave', weights: { wave: 1 } })
    expect(messages(warn)).toEqual(['layer "arms": no clip "nope"', 'layer "arms": no clip "gone"'])
  })
})

describe('a layer, a bone or a clip that does not exist (issue #460)', () => {
  it('warns once for each and leaves the base and the layer as they were', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const blends = { Mix: { param: 'speed', points: [{ clip: 'walk', at: 0 }] } }
    const game = await bodies({ Hero: { initialClip: 'walk', blends, layers: { arms: ARMS } }, Plain: { initialClip: 'walk' } })
    const hero = animatorOf(game, 'Hero')
    for (let frame = 0; frame < 10; frame += 1) {
      for (const layer of ['nope', 'constructor']) hero.playLayer(layer, 'block')
      for (const clip of ['nope', 'constructor', 'Mix']) hero.playLayer('arms', clip)
      step(game, 1)
    }

    expect(messages(warn)).toEqual(['no layer "nope"', 'no layer "constructor"', 'layer "arms": no clip "nope"', 'layer "arms": no clip "constructor"', 'layer "arms": no clip "Mix"'])
    expect(hero.layerFinished('nope')).toBe(false)
    expect(armsOf(game)).toEqual(BLOCKING)
    expect(poseOf(game, 'Hero', LEGS)).toEqual(poseOf(game, 'Plain', LEGS))
  })

  it('takes the bones there are, and stays silent without its authored clip', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const layers = { arms: { bones: ['tail', 'spine.01'], clip: 'block' }, legs: { bones: ['leg.l'], clip: 'nope' }, none: { bones: [''] } }
    const game = await bodies({ Hero: { initialClip: 'walk', layers }, Plain: { initialClip: 'walk' } })
    step(game, 10)

    expect(messages(warn)).toEqual(['layer "arms": the Model has no bone "tail"', 'layer "none": the Model has no bone ""', 'layer "legs": no clip "nope"'])
    expect(animatorOf(game, 'Hero').inspectState().layers).toEqual({ arms: BLOCKING, legs: SILENT, none: SILENT })
    expect(poseOf(game, 'Hero', LEGS)).toEqual(poseOf(game, 'Plain', LEGS))
  })
})
