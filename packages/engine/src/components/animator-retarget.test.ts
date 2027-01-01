// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import type { LoadedModel, ModelBackend } from '../assets/model-backend.js'
import type { BoneMap } from '../assets/glb-document.js'
import type { Game } from '../game.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { StateMachine } from '../state/state-machine.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { step } from '../test-rig.js'
import { LIBRARY, openArmed, placeOf, placeTrack, sceneOf, TO_OPEN_ARMED, turnTrack, withRoot, type TestSkeleton } from '../test-skeleton.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { Model } from './model.js'

// Issue #449: an Animator plays the converted clips of another skeleton as any other clip.

use3dTestEnvironment()

const HERO = '/hero.glb'
const LIBRARY_URL = '/library.glb'
/** Quarter turn: from hanging down to pointing at the character's side. */
const QUARTER = Math.PI / 2
const FILE = { file: LIBRARY_URL, boneMap: 'library' }
/** The library's `stride` alone, in a file of one clip. */
const STRIDE_URL = '/stride.glb'

/** The library's clips: `raise` holds the left arm out, `hang` holds it down, and `stride` travels 2 ahead in a second. */
function libraryFile(): LoadedModel {
  const scene = sceneOf(withRoot(LIBRARY), { skin: false })
  const animations = [
    new THREE.AnimationClip('raise', 1, [turnTrack(scene, 'upperarm.l', [[0, [0, 0, QUARTER]], [1, [0, 0, QUARTER]]])]),
    new THREE.AnimationClip('hang', 1, [turnTrack(scene, 'upperarm.l', [[0, [0, 0, 0]], [1, [0, 0, 0]]])]),
    new THREE.AnimationClip('stride', 1, [placeTrack(scene, 'root', [[0, [0, 0, 0.3]], [1, [0, 0, 2.3]]])]),
  ]
  return { scene, animations }
}

/** Serves the library and a Model whose own sidestep travels on its hips. */
class SkeletonBackend implements ModelBackend {
  constructor(private readonly skeleton: TestSkeleton) {}

  load(url: string): Promise<LoadedModel> {
    if (url === LIBRARY_URL) return Promise.resolve(libraryFile())
    if (url === STRIDE_URL) {
      const { scene, animations } = libraryFile()
      return Promise.resolve({ scene, animations: animations.filter((clip) => clip.name === 'stride') })
    }
    const scene = sceneOf(this.skeleton)
    const sidestep = new THREE.AnimationClip('sidestep', 1, [placeTrack(scene, 'Hips', [[0, [0.25, 1.5, 0]], [1, [2.25, 1.5, 0]]])])
    return Promise.resolve({ scene, animations: [sidestep] })
  }
}

/** A character with an Animator of the given props, and any components after it. */
const hero = (name: string, animator: Record<string, unknown>, more: SceneEntityJson['components'] = []): SceneEntityJson => ({
  name,
  components: [{ type: 'Model', props: { src: HERO } }, { type: 'Animator', props: { animationFiles: [FILE], ...animator } }, ...more],
})

/** A loaded Game of `entities`, 1.5 times the library's height. */
async function gameOf(entities: SceneEntityJson[], skeleton: TestSkeleton = openArmed(1.5), boneMaps: Record<string, BoneMap> = { library: TO_OPEN_ARMED }): Promise<Game> {
  const { game } = await ready3dGame(undefined, undefined, { models: new SkeletonBackend(skeleton) })
  loadScene(game, scene3d(entities), { ...registryOf({ Model, Animator, StateMachine }), boneMaps })
  await game.assets.ready()
  return game
}

const animatorOf = (game: Game, name: string): Animator => defined(defined(game.find(name)).get(Animator))
const modelOf = (game: Game, name: string): THREE.Object3D => defined(defined(defined(game.find(name)).get(Model)).handle).root

/** How far the left upper arm is from hanging down, in radians. */
function armRaised(game: Game, name: string): number {
  const model = modelOf(game, name)
  model.updateWorldMatrix(true, true)
  return placeOf(model, 'LeftForeArm').sub(placeOf(model, 'LeftArm')).angleTo(new THREE.Vector3(0, -1, 0))
}

/** The converted clips the mixers were given, by clip name. */
function convertedClips(clipAction: { mock: { calls: readonly (readonly unknown[])[] } }, name: string): THREE.AnimationClip[] {
  return clipAction.mock.calls
    .map(([clip]) => clip)
    .filter((clip): clip is THREE.AnimationClip => clip instanceof THREE.AnimationClip && clip.name === name && clip.tracks.some((track) => track.name.startsWith('LeftArm')))
}

describe('converted clips are shared (issue #449)', () => {
  it('gives two characters with the same Model, file and map one clip, and another map its own', async () => {
    const clipAction = vi.spyOn(THREE.AnimationMixer.prototype, 'clipAction')
    // The same name with other content is another map: only `hips` differs.
    const inline = { file: LIBRARY_URL, boneMap: { ...TO_OPEN_ARMED, hips: 'Spine' } }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await gameOf([hero('A', {}), hero('B', {}), hero('C', { animationFiles: [inline] })])

    const [a, b, c, ...rest] = convertedClips(clipAction, 'raise')
    expect(rest).toEqual([])
    expect(b).toBe(a)
    expect(defined(c)).not.toBe(a)
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('converted clips play as any other (issue #449)', () => {
  it('as the initial clip, on a character with another rest and another size', async () => {
    const game = await gameOf([hero('Hero', { initialClip: 'raise' })])
    step(game, 5)

    expect(armRaised(game, 'Hero')).toBeCloseTo(QUARTER, 2)
  })

  it('in a fade between two of them', async () => {
    const game = await gameOf([hero('Hero', { initialClip: 'hang', fade: 0.2 })])
    step(game, 5)
    expect(armRaised(game, 'Hero')).toBeLessThan(0.01)
    animatorOf(game, 'Hero').play('raise')
    step(game, 6)

    expect(animatorOf(game, 'Hero').inspectState().weights).toEqual({ hang: match.closeTo(0.5, 6), raise: match.closeTo(0.5, 6) })
    expect(armRaised(game, 'Hero')).toBeCloseTo(QUARTER / 2, 1)
  })

  it('in a blend, by its parameter', async () => {
    const blends = { Wave: { param: 'lift', points: [{ clip: 'hang', at: 0 }, { clip: 'raise', at: 1 }], smoothing: 0 } }
    const game = await gameOf([hero('Hero', { blends, initialClip: 'Wave' })])
    animatorOf(game, 'Hero').setParam('lift', 0.5)
    step(game, 5)

    expect(armRaised(game, 'Hero')).toBeCloseTo(QUARTER / 2, 1)
  })

  it('from a state of a StateMachine', async () => {
    const machine = { type: 'StateMachine', props: { initial: 'greet', states: { greet: { clip: 'raise' } } } }
    const game = await gameOf([hero('Hero', {}, [machine])])
    step(game, 5)

    expect(animatorOf(game, 'Hero').current).toBe('raise')
    expect(armRaised(game, 'Hero')).toBeCloseTo(QUARTER, 2)
  })

  it('in the editor’s preview, which steps the Animator alone', async () => {
    const game = await gameOf([hero('Hero', {})])
    game.simulate = false
    const animator = animatorOf(game, 'Hero')
    animator.play('raise')
    animator.previewStep(1 / 60)

    expect(armRaised(game, 'Hero')).toBeCloseTo(QUARTER, 2)
  })
})

describe('root motion of a converted clip (issue #449)', () => {
  it.each([
    ['the hips are the root bone', openArmed(1.5), ''],
    ['the hips hang from a root turned 90° in x', withRoot(openArmed(1.5), [QUARTER, 0, 0]), ''],
    ['the hips under that turned root are named explicitly', withRoot(openArmed(1.5), [QUARTER, 0, 0]), 'Hips'],
  ] as const)('moves the entity by the travel, scaled, and the pose stays over it, when %s', async (_case, skeleton, rootBone) => {
    const game = await gameOf([hero('Hero', { rootBone, initialClip: 'stride', clips: { stride: { rootMotion: true } } })], skeleton)
    step(game, 30)

    // Half of the library's 2, at 1.5 times its height.
    const entity = defined(game.find('Hero'))
    expect(entity.position.toArray()).toEqual([match.closeTo(0, 4), 0, match.closeTo(1.5, 4)])
    const model = modelOf(game, 'Hero')
    model.updateWorldMatrix(true, true)
    const hips = placeOf(model, 'Hips').sub(entity.node.getWorldPosition(new THREE.Vector3()))
    expect(hips.toArray()).toEqual([match.closeTo(0, 4), match.closeTo(1.5, 4), match.closeTo(0, 4)])
  })
})

it.each([
  ['the hips are the root bone', openArmed(1.5), ''],
  ['the hips hang from a root turned 90° in x', withRoot(openArmed(1.5), [QUARTER, 0, 0]), ''],
  ['the hips under that turned root are named explicitly', withRoot(openArmed(1.5), [QUARTER, 0, 0]), 'Hips'],
] as const)('holds a converted clip with inPlace where it is, and moves nobody, when %s (issue #564)', async (_case, skeleton, rootBone) => {
  const game = await gameOf([hero('Hero', { rootBone, initialClip: 'stride', clips: { stride: { inPlace: true } } })], skeleton)
  step(game, 30)

  const entity = defined(game.find('Hero'))
  expect(entity.position.toArray()).toEqual([0, 0, 0])
  const model = modelOf(game, 'Hero')
  model.updateWorldMatrix(true, true)
  expect(placeOf(model, 'Hips').toArray()).toEqual([match.closeTo(0, 4), match.closeTo(1.5, 4), match.closeTo(0, 4)])
})

it('moves the entity by the map’s hips under the name an as gives the clip (issue #558)', async () => {
  const animationFiles = [{ file: STRIDE_URL, boneMap: 'library', as: 'march' }]
  const props = { animationFiles, initialClip: 'march', clips: { march: { rootMotion: true } } }
  // The hips hang from a turned root, so the conversion leaves their travel on it.
  const game = await gameOf([hero('Hero', props)], withRoot(openArmed(1.5), [QUARTER, 0, 0]))
  step(game, 30)

  expect(defined(game.find('Hero')).position.toArray()).toEqual([match.closeTo(0, 4), 0, match.closeTo(1.5, 4)])
})

it('blends an own hips track and converted top-joint travel with one named root', async () => {
  const blends = { Move: { param: 'side', points: [{ clip: 'stride', at: 0 }, { clip: 'sidestep', at: 1 }], smoothing: 0 } }
  const clips = { stride: { rootMotion: true }, sidestep: { rootMotion: true } }
  const skeleton = withRoot(openArmed(1.5), [0, QUARTER, 0])
  const game = await gameOf([hero('Hero', { rootBone: 'Hips', initialClip: 'Move', blends, clips })], skeleton)
  const animator = animatorOf(game, 'Hero')
  animator.setParam('side', 0.5)
  step(game, 30)

  const entity = defined(game.find('Hero'))
  expect(entity.position.toArray()).toEqual([match.closeTo(0.5, 4), 0, match.closeTo(0.75, 4)])
  const model = modelOf(game, 'Hero')
  expect(placeOf(model, 'root').toArray()).toEqual(entity.position.toArray())
  expect(placeOf(model, 'Hips').sub(entity.position).toArray()).toEqual([match.closeTo(0, 4), match.closeTo(1.5, 4), match.closeTo(0, 4)])
  expect(animator.inspectState()).toMatchObject({ rootBone: 'Hips', rootMotion: { x: match.closeTo(1 / 60, 4), z: match.closeTo(1.5 / 60, 4) } })
})
