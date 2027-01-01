// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { AssetLoader } from '../assets/asset-loader.js'
import { flush } from '../assets/test-helpers.js'
import type { Entity } from '../entity.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { clipsGlb, turning } from '../test-glb.js'
import { animatedRig, bonesOf, step } from '../test-rig.js'
import { defined, match } from '../test-support.js'

// Issue #449: an entry of `animationFiles` that names a bone map, on the rig
// (root, leg.L, leg.R) and a file whose skeleton calls two of them otherwise.

use3dTestEnvironment()

const MOVES = '/moves.glb'
const MORE = '/more.glb'
/** The rig's own clips, in file order. */
const OWN = ['idle', 'walk', 'jump']
const FOREIGN_MAP = { hips: 'root', bones: { Base: 'root', Bone_L: 'leg.L' } }
/** Turns the left leg, to 60° in a second, on a root that stays. */
const FOREIGN_WAVE = turning('wave', ['Bone_L']).tracks.concat({ node: 'Base', path: 'translation', from: [0, 0, 0], to: [0, 0, 0] })
const foreign = { files: { [MOVES]: clipsGlb([{ name: 'wave', seconds: 1, tracks: FOREIGN_WAVE }]) }, boneMaps: { foreign: FOREIGN_MAP } }

/** How far each bone is turned about x: root, left leg, right leg. */
const turnsOf = (entity: Entity): number[] => bonesOf(entity).map((bone) => bone.quaternion.x)
/** The x of a leg's quaternion half way to 60°. */
const HALF_WAY = match.closeTo(Math.sin(Math.PI / 12), 3)

describe('an animation file with a bone map (issue #449)', () => {
  it('loads the url the registry resolves and moves the bones the map pairs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, entity, animator } = await animatedRig({ animationFiles: [{ file: 'waica:moves.glb', boneMap: 'foreign' }], initialClip: 'wave' }, foreign)
    step(game, 30)

    expect(animator.animationFiles).toEqual([{ file: '/assets/moves.glb', boneMap: FOREIGN_MAP }])
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
    expect(warn).not.toHaveBeenCalled()
  })

  it('takes a map by its name from code too, on a live Animator', async () => {
    const { game, entity, animator } = await animatedRig({}, foreign)
    animator.animationFiles = [{ file: MOVES, boneMap: 'foreign' }]
    animator.play('wave')
    await game.assets.ready()
    step(game, 30)

    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
  })

  it('plays the converted clip under the name its entry gives it (issue #558)', async () => {
    const { game, entity, animator } = await animatedRig({ animationFiles: [{ file: MOVES, boneMap: 'foreign', as: 'trot' }], initialClip: 'trot' }, foreign)
    step(game, 30)

    expect(animator.clipNames).toEqual([...OWN, 'trot'])
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
  })

  it('builds again when only the map changes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { game, animator } = await animatedRig({ animationFiles: [MOVES] }, foreign)
    expect(animator.clipNames).toEqual(OWN)
    animator.animationFiles = [{ file: MOVES, boneMap: 'foreign' }]
    step(game, 1)
    await flush()

    expect(animator.clipNames).toEqual([...OWN, 'wave'])
  })
})

describe('a bone map written in the entry itself (issue #449)', () => {
  it('does not build again when code writes an equal one again', async () => {
    const listed = () => [{ file: MOVES, boneMap: structuredClone(FOREIGN_MAP) }]
    const { game, entity, animator } = await animatedRig({ animationFiles: listed(), initialClip: 'wave' }, foreign)
    for (let frame = 0; frame < 30; frame += 1) {
      animator.animationFiles = listed()
      step(game, 1)
    }

    expect(animator.clipsPending).toBe(false)
    expect(turnsOf(entity)).toEqual([0, HALF_WAY, 0])
  })
})

describe('an animation file with no bone map (issue #449)', () => {
  it('gives the mixer the very clips it loaded, though its nodes rest elsewhere', async () => {
    const convert = vi.spyOn(AssetLoader.prototype, 'retargetedClips')
    const clipAction = vi.spyOn(THREE.AnimationMixer.prototype, 'clipAction')
    const files = { [MOVES]: clipsGlb([turning('wave', ['leg.L'])]), [MORE]: clipsGlb([turning('kick', ['leg.R'])]) }
    const { game } = await animatedRig({ animationFiles: [MOVES, { file: MORE }] }, { files })
    const loaded = [game.assets.clips(MOVES), game.assets.clips(MORE)]
    await Promise.all(loaded.map(({ settled }) => settled))
    const played = clipAction.mock.calls.map(([clip]) => clip)

    for (const { animations } of loaded) expect(played.filter((clip) => clip === defined(animations[0]))).toHaveLength(1)
    expect(convert).not.toHaveBeenCalled()
  })
})

describe('an entry of animationFiles that cannot be used whole (issue #449)', () => {
  it.each([
    ['a map the registry does not have', { file: MOVES, boneMap: 'lost' }, 'no bone map "lost": it must be one of boneMaps in src/game.json, which src/main.ts passes on in its registry (boneMaps: settings.boneMaps)'],
    ['a null map', { file: MOVES, boneMap: null }, 'no bone map null'],
    ['a list for a map', { file: MOVES, boneMap: [] }, 'no bone map []'],
    ['a pair that is not text', { file: MOVES, boneMap: { hips: 'root', bones: { Base: 'root', Bone_L: 3 } } }, 'its bone map pairs "Bone_L" with something that is not a bone'],
    ['a map with no hips', { file: MOVES, boneMap: { bones: FOREIGN_MAP.bones } }, 'its bone map has no hips'],
    ['no file', { boneMap: 'foreign' }, 'animationFiles must be a list of model files'],
  ])('warns once with %s, and the Model’s own clips play', async (_case, entry, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, entity } = await animatedRig({ animationFiles: [entry], initialClip: 'walk' }, foreign)
    step(game, 12)

    expect(turnsOf(entity)).toEqual([0, HALF_WAY, match.closeTo(-Math.sin(Math.PI / 12), 3)])
    expect(warn.mock.calls.map(([text]) => String(text))).toEqual([match.stringContaining(message)])
  })
})
