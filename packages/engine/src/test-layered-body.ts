// Test support for the Animator's layers (issues #460 and #465), excluded from
// builds: a small body with a torso over its legs, clips that pose every bone
// of it, two other files with clips for it, one made for another skeleton, and
// the body in a file that repeats a name.
import * as THREE from 'three/webgpu'
import { gltfNodeName, type BoneMap } from './assets/glb-document.js'
import type { LoadedModel, ModelBackend } from './assets/model-backend.js'
import { flush } from './assets/test-helpers.js'
import { Animator } from './components/animator.js'
import { Model } from './components/model.js'
import type { Game } from './game.js'
import { loadScene } from './scene.js'
import { StateMachine } from './state/state-machine.js'
import { ready3dGame, registryOf, scene3d } from './test-game-3d.js'
import { bonesOf, step } from './test-rig.js'
import { LIBRARY, nodeOf, sceneOf, turnTrack, type TestSkeleton } from './test-skeleton.js'
import { defined, match } from './test-support.js'

const BODY_URL = '/body.glb'
/** A file with clips for the same skeleton. */
export const MOVES_URL = '/moves.glb'
/** A file with clips for the skeleton of test-skeleton.ts's LIBRARY. */
export const LIBRARY_URL = '/library.glb'
/** The body in a file with a node before it that is called `arm.l` too, so three gives the bone another name. */
export const TWINS_URL = '/twins.glb'
/** What three calls that bone. */
export const RENAMED_ARM = 'arml_1'

/** The bones from `spine.01` down the arm, and the ones out of it. */
export const TORSO = ['spine.01', 'arm.l', 'hand.l']
export const LEGS = ['hips', 'leg.l']
export const EVERY_BONE = [...LEGS, ...TORSO]

const BODY: TestSkeleton = {
  hips: { at: [0, 1, 0] },
  'leg.l': { at: [0.1, 0.9, 0], parent: 'hips' },
  'spine.01': { at: [0, 1.2, 0], parent: 'hips' },
  'arm.l': { at: [0.2, 1.4, 0], parent: 'spine.01' },
  'hand.l': { at: [0.6, 1.4, 0], parent: 'arm.l' },
}

/** The library's bones as the body calls them. */
export const LIBRARY_TO_BODY: BoneMap = {
  hips: 'hips',
  bones: { pelvis: 'hips', 'upperarm.l': 'arm.l', 'lowerarm.l': 'hand.l', 'thigh.l': 'leg.l' },
}

type Turn = readonly [number, number, number]

/** A clip that turns each of `bones` from one local rotation to another, as Euler angles. */
function turning(name: string, bones: readonly string[], [seconds, from, to]: readonly [number, Turn, Turn]): THREE.AnimationClip {
  const keys = [from, to].flatMap((turn) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)).toArray())
  return new THREE.AnimationClip(name, seconds, bones.map((bone) => new THREE.QuaternionKeyframeTrack(`${gltfNodeName(bone)}.quaternion`, [0, seconds], keys)))
}

/** `stand` and `block` hold a pose; `wave` moves the arm alone; `dash` also carries the hips 2 ahead in its second. */
function bodyClips(): THREE.AnimationClip[] {
  const dash = turning('dash', EVERY_BONE, [1, [0, 0, 0], [0.4, 0, 0]])
  dash.tracks.push(new THREE.VectorKeyframeTrack('hips.position', [0, 1], [0, 1, 0, 0, 1, 2]))
  return [
    turning('stand', EVERY_BONE, [1, [0.5, 0, 0], [0.5, 0, 0]]),
    turning('walk', EVERY_BONE, [0.8, [-0.6, 0, 0], [0.6, 0.1, 0]]),
    turning('run', EVERY_BONE, [0.6, [0.9, 0, 0], [-0.9, 0, 0.2]]),
    turning('fall', EVERY_BONE, [0.5, [0, 0, 0], [0, 0.7, 0]]),
    turning('block', EVERY_BONE, [1, [0, 0, 1.2], [0, 0, 1.2]]),
    turning('strike', EVERY_BONE, [0.25, [0, 0, 0], [0, 0, -1]]),
    turning('wave', ['arm.l'], [1, [0, 1, 0], [0, 1, 0]]),
    dash,
  ]
}

/**
 * The body as three's loader gives it when another node took the name `arm.l`
 * first: the bone gets a suffix and keeps the file's name in `userData.name`,
 * where the `extras` of the hips left something that is not a name.
 */
function twins(): LoadedModel {
  const scene = sceneOf(BODY)
  const arm = nodeOf(scene, 'arm.l')
  const first = new THREE.Object3D()
  first.name = arm.name
  arm.name = RENAMED_ARM
  for (const node of [first, arm]) node.userData.name = 'arm.l'
  nodeOf(scene, 'hips').userData.name = 5
  scene.add(first)
  const animations = bodyClips()
  for (const track of animations.flatMap((clip) => clip.tracks)) track.name = track.name.replace(`${first.name}.`, `${RENAMED_ARM}.`)
  return { scene, animations }
}

/** Serves the body, the same one with a repeated name, a file with `salute` for its own skeleton and the library with `raise` for another. */
class BodyBackend implements ModelBackend {
  load(url: string): Promise<LoadedModel> {
    if (url === MOVES_URL) return Promise.resolve({ scene: sceneOf(BODY, { skin: false }), animations: [turning('salute', EVERY_BONE, [1, [0, 0.8, 0], [0, 0.8, 0]])] })
    if (url === TWINS_URL) return Promise.resolve(twins())
    if (url !== LIBRARY_URL) return Promise.resolve({ scene: sceneOf(BODY), animations: bodyClips() })
    const scene = sceneOf(LIBRARY, { skin: false })
    const raised = [[0, [0, 0, 1.5]], [1, [0, 0, 1.5]]] as const
    return Promise.resolve({ scene, animations: [new THREE.AnimationClip('raise', 1, ['upperarm.l', 'thigh.l'].map((bone) => turnTrack(scene, bone, raised)))] })
  }
}

/** A Game whose entities draw the body of `src`, each with an Animator of the given props; its files have not arrived yet. */
export async function loadingBodies(animators: Readonly<Record<string, Record<string, unknown>>>, src = BODY_URL): Promise<Game> {
  const { game } = await ready3dGame(undefined, undefined, { models: new BodyBackend() })
  const entities = Object.entries(animators).map(([name, props]) => ({ name, components: [{ type: 'Model', props: { src } }, { type: 'Animator', props }] }))
  loadScene(game, scene3d(entities), { ...registryOf({ Model, Animator, StateMachine }), boneMaps: { library: LIBRARY_TO_BODY } })
  return game
}

/** `loadingBodies` with its files there. */
export async function bodies(animators: Readonly<Record<string, Record<string, unknown>>>, src = BODY_URL): Promise<Game> {
  const game = await loadingBodies(animators, src)
  await game.assets.ready()
  return game
}

export const animatorOf = (game: Game, name: string): Animator => defined(defined(game.find(name)).get(Animator))

/** Sets the entity's Model again: a new clone, which its Animator sees on a step and builds over. */
export async function rebuildModel(game: Game, name: string): Promise<void> {
  defined(defined(game.find(name)).get(Model)).src = BODY_URL
  await game.assets.ready()
  step(game, 1)
  await flush()
}

/** The same numbers, give or take a rounding. */
export const near = (pose: readonly number[][]): unknown[] => pose.map((bone) => bone.map((value) => match.closeTo(value, 6)))

/** The local rotation of each of `bones`, exactly as three holds it. */
export function poseOf(game: Game, name: string, bones: readonly string[]): number[][] {
  const all = bonesOf(defined(game.find(name)))
  return bones.map((bone) => defined(all.find((candidate) => candidate.name === gltfNodeName(bone)), bone).quaternion.toArray())
}
