// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { Component } from '../component.js'
import type { Game } from '../game.js'
import { loadScene, type SceneEntityJson, type SceneJson } from '../scene.js'
import { StateMachine } from '../state/state-machine.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR } from '../test-physics-3d.js'
import { bonesOf, rigEntity, rigGame, step } from '../test-rig.js'
import { sceneOf } from '../test-skeleton.js'
import { defined, match } from '../test-support.js'
import { Animator } from './animator.js'
import { rootBoneOf } from './animator-root-motion.js'
import { Collider } from './collider.js'
import { Model } from './model.js'
import { RigidBody } from './rigid-body.js'

// Issue #207: a clip with root motion moves its entity by its root bone's
// travel, step by step, instead of playing in place.

use3dTestEnvironment()

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * Synthetic clips over the rig's `root` bone (the fixture's clips never move
 * it on x or z): `dash` travels 2 along +z in 1 s at a steady 2 u/s, hopping
 * 0.2 up half way; `strafe` travels 1 along +x every 0.5 s cycle.
 */
const DASH = new THREE.AnimationClip('dash', 1, [new THREE.VectorKeyframeTrack('root.position', [0, 0.5, 1], [0, 0, 0, 0, 0.2, 1, 0, 0, 2])])
const STRAFE = new THREE.AnimationClip('strafe', 0.5, [new THREE.VectorKeyframeTrack('root.position', [0, 0.5], [0, 0, 0, 1, 0, 0])])
const CLIPS = [DASH, STRAFE]

class StepTurn extends Component {
  static override componentName = 'StepTurn'
  static override updateAfter = ['Animator']
  override onUpdate(): void {
    this.entity.node.rotation.y = Math.PI / 2
    this.entity.position.z = Math.min(this.entity.position.z, 0.01)
  }
}

/** A loaded rig Game of `entities`, with the synthetic clips and the physics components. */
async function rootGame(entities: SceneEntityJson[]): Promise<Game> {
  const game = await rigGame(entities, { clips: CLIPS, components: { Collider, RigidBody, StepTurn } })
  await game.assets.ready()
  return game
}

const animatorOf = (game: Game, name = 'Rig'): Animator => defined(defined(game.find(name)).get(Animator))
const positionOf = (game: Game, name = 'Rig'): number[] => defined(game.find(name)).position.toArray()
const rootOf = (game: Game, name = 'Rig'): THREE.Bone => defined(bonesOf(defined(game.find(name)))[0])

/** A rig entity at `position` with the given body components after its Model and Animator. */
function rigWithBody(animator: Record<string, unknown>, body: SceneEntityJson['components'], position: [number, number, number] = [0, 0, 0]): SceneEntityJson {
  const entity = rigEntity('Rig', animator)
  return { ...entity, position, components: [...(entity.components ?? []), ...(body ?? [])] }
}

/** A rig entity standing in a kinematic capsule on the floor. */
function walkingRig(animator: Record<string, unknown>): SceneEntityJson {
  return rigWithBody(animator, [
    { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, offset: [0, 0.9, 0] } },
    { type: 'RigidBody', props: { type: 'kinematic' } },
  ])
}

describe('a clip with rootMotion moves its entity (issue #207)', () => {
  it('plays in place without rootMotion: the root bone travels and the entity stays', async () => {
    const game = await rootGame([rigEntity('Rig', { initialClip: 'dash' })])

    step(game, 15)

    expect(positionOf(game)).toEqual([0, 0, 0])
    expect(rootOf(game).position.z).toBeCloseTo(0.5, 5)
  })

  it('moves the entity by the root’s travel on x and z, holding the root still there and keeping its hop', async () => {
    const game = await rootGame([rigEntity('Rig', { initialClip: 'dash', clips: { dash: { rootMotion: true } } })])

    step(game, 15)

    expect(positionOf(game)).toEqual([0, 0, match.closeTo(0.5, 5)])
    const root = rootOf(game)
    expect([root.position.x, root.position.z]).toEqual([0, 0])
    expect(root.position.y).toBeCloseTo(0.1, 5)
  })

  it('reports the last step’s travel in the Runtime Snapshot’s rootMotion', async () => {
    const game = await rootGame([rigEntity('Rig', { initialClip: 'dash', clips: { dash: { rootMotion: true } } })])
    expect(animatorOf(game).inspectState().rootMotion).toEqual({ x: 0, z: 0 })

    step(game, 3)

    expect(animatorOf(game).inspectState().rootMotion).toEqual({ x: 0, z: match.closeTo(2 / 60, 6) })
  })

  it('turns and scales the travel by the entity: yawed 90° and scaled 2, a travel along +z moves it twice as far along +x', async () => {
    const entity = { ...rigEntity('Rig', { initialClip: 'dash', clips: { dash: { rootMotion: true } } }), rotation: [0, 90, 0], scale: [2, 2, 2] } satisfies SceneEntityJson
    const game = await rootGame([entity])

    step(game, 30)

    const [x, y, z] = positionOf(game)
    expect([x, y]).toEqual([match.closeTo(2, 5), 0])
    expect(Math.abs(defined(z))).toBeLessThan(1e-6)
  })

})

describe('root travel over the clip’s time (issue #207)', () => {
  it('stops with a one-shot: a loop: false dash travels its 2 and holds there', async () => {
    const game = await rootGame([rigEntity('Rig', { initialClip: 'dash', clips: { dash: { rootMotion: true, loop: false } } })])

    step(game, 90)

    expect(positionOf(game)).toEqual([0, 0, match.closeTo(2, 5)])
    expect(animatorOf(game).clipFinished).toBe(true)
    expect(animatorOf(game).inspectState().rootMotion).toEqual({ x: 0, z: 0 })
  })

  it('keeps traveling across a loop’s wrap: 45 steps of a 0.5 s strafe are one and a half laps', async () => {
    const game = await rootGame([rigEntity('Rig', { initialClip: 'strafe', clips: { strafe: { rootMotion: true } } })])

    step(game, 45)

    expect(positionOf(game)).toEqual([match.closeTo(1.5, 5), 0, 0])
    expect(rootOf(game).position.x).toBe(0)
  })

  it('travels the same distance in less time at a higher speed', async () => {
    const game = await rootGame([rigEntity('Rig', { initialClip: 'dash', clips: { dash: { rootMotion: true, loop: false, speed: 2 } } })])

    step(game, 30)

    expect(positionOf(game)).toEqual([0, 0, match.closeTo(2, 5)])
  })

})

describe('root travel in a mix (issue #207)', () => {
  it('moves by the clip’s weight during a fade: 30 steps of a 0.5 s fade in cover 31/60 of the cut’s travel', async () => {
    const game = await rootGame([rigEntity('Rig', { clips: { dash: { rootMotion: true, fade: 0.5 } } })])
    animatorOf(game).play('idle')
    step(game, 10)
    animatorOf(game).play('dash')

    step(game, 30)

    // Step k of the fade weighs dash k/30 over a step of 2/60: Σ k/30 · 2/60 for k = 1..30 is 31/60.
    expect(positionOf(game)).toEqual([0, 0, match.closeTo(31 / 60, 5)])
  })

  it('moves by each point’s share inside a blend: half strafe, half idle for one cycle travels half a lap', async () => {
    const blend = { param: 'speed', points: [{ clip: 'idle', at: 0 }, { clip: 'strafe', at: 1 }], smoothing: 0 }
    const game = await rootGame([rigEntity('Rig', { clips: { strafe: { rootMotion: true } }, blends: { Mix: blend } })])
    animatorOf(game).setParam('speed', 0.5)
    animatorOf(game).play('Mix')

    // The cycle interpolates 1 s of idle and 0.5 s of strafe at half each: 0.75 s, 45 steps.
    step(game, 45)

    expect(positionOf(game)).toEqual([match.closeTo(0.5, 5), 0, 0])
    expect(rootOf(game).position.x).toBe(0)
  })

})

describe('root motion and the component update schedule', () => {
  it('moves a kinematic body in the facing set by a later component in that same step', async () => {
    const rig = walkingRig({ initialClip: 'dash', clips: { dash: { rootMotion: true } } })
    rig.components?.push({ type: 'StepTurn' })
    const game = await rootGame([FLOOR, rig])

    step(game, 1)

    expect(animatorOf(game).inspectState().rootMotion).toEqual({ x: match.closeTo(2 / 60, 6), z: match.closeTo(0, 6) })
    const [x, , z] = positionOf(game)
    expect([x, z]).toEqual([match.closeTo(2 / 60, 6), match.closeTo(0, 6)])
  })

  it('keeps bodyless travel inside onUpdate so a later component can clamp it', async () => {
    const rig = rigEntity('Rig', { initialClip: 'dash', clips: { dash: { rootMotion: true } } })
    rig.components?.push({ type: 'StepTurn' })
    const game = await rootGame([rig])

    step(game, 1)

    expect(positionOf(game)).toEqual([0, 0, 0.01])
    expect(animatorOf(game).inspectState().rootMotion).toEqual({ x: 0, z: match.closeTo(2 / 60, 6) })
    step(game, 1)
    expect(positionOf(game)).toEqual([match.closeTo(2 / 60, 6), 0, 0.01])
  })
})

describe('root motion and bodies (issue #207)', () => {
  it('moves a kinematic body through the character controller: it stops at a wall and stays on the floor', async () => {
    const wall: SceneEntityJson = { name: 'Wall', position: [0, 1, 1.5], components: [{ type: 'Collider', props: { size: [4, 2, 1] } }] }
    const game = await rootGame([FLOOR, wall, walkingRig({ initialClip: 'dash', clips: { dash: { rootMotion: true } } })])

    step(game, 60)

    const [, y, z] = positionOf(game)
    // The wall's near face is at z = 1; the capsule's radius keeps its centre 0.4 short of it.
    expect(defined(z)).toBeCloseTo(0.6, 1)
    expect(defined(z)).toBeLessThan(0.62)
    expect(defined(y)).toBeCloseTo(0, 1)
    expect(defined(defined(game.find('Rig')).get(RigidBody)).grounded).toBe(true)
  })

  it('adds to the kinematic body’s desired velocity', async () => {
    const game = await rootGame([FLOOR, walkingRig({ initialClip: 'strafe', clips: { strafe: { rootMotion: true } } })])
    defined(defined(game.find('Rig')).get(RigidBody)).desiredVelocity = { x: 0, z: -3 }

    step(game, 30)

    const [x, , z] = positionOf(game)
    expect([x, z]).toEqual([match.closeTo(1, 2), match.closeTo(-1.5, 2)])
  })

  it('plays root-motion clips in place in an edit-mode preview: previewStep moves nothing', async () => {
    const game = await rootGame([rigEntity('Rig', { initialClip: 'dash', clips: { dash: { rootMotion: true } } })])
    game.simulate = false

    for (let frame = 0; frame < 15; frame += 1) animatorOf(game).previewStep(1 / 60)

    expect(positionOf(game)).toEqual([0, 0, 0])
    expect(rootOf(game).position.z).toBe(0)
  })

  it('leaves a dynamic body where its body puts it and warns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const dash = { initialClip: 'dash', clips: { dash: { rootMotion: true } } }
    const crate = rigWithBody(dash, [{ type: 'Collider', props: { size: [1, 1, 1], offset: [0, 0.5, 0] } }, { type: 'RigidBody' }], [0, 2, 0])
    const game = await rootGame([FLOOR, crate])

    step(game, 30)

    const [x, , z] = positionOf(game)
    expect([x, z]).toEqual([match.closeTo(0, 6), match.closeTo(0, 6)])
    expect(warn.mock.calls.filter(([message]) => String(message).includes('root motion moves a kinematic RigidBody'))).toHaveLength(1)
  })

})

describe('root motion that cannot play (issue #207)', () => {
  it('plays a rootMotion that is not true or false in place, warning once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await rootGame([rigEntity('Rig', { initialClip: 'dash', clips: { dash: { rootMotion: 'yes' } } })])

    step(game, 15)

    expect(positionOf(game)).toEqual([0, 0, 0])
    expect(warn.mock.calls.filter(([message]) => String(message).includes('clips.dash.rootMotion must be true or false'))).toHaveLength(1)
  })

  it('plays a root-motion clip that never moves the root bone in place, warning once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await rootGame([rigEntity('Rig', { initialClip: 'walk', clips: { walk: { rootMotion: true } } })])

    step(game, 15)

    expect(positionOf(game)).toEqual([0, 0, 0])
    expect(warn.mock.calls.filter(([message]) => String(message).includes('never moves the root bone "root"'))).toHaveLength(1)
  })
})

const HIP_ROLL = new THREE.AnimationClip('roll', 1, [new THREE.VectorKeyframeTrack('hips.position', [0, 1], [0.625, 1, 0.75, 1.125, 1.5, 2.75])])
const LAYER_ROLL = new THREE.AnimationClip('layerRoll', 1, [
  ...HIP_ROLL.tracks,
  new THREE.VectorKeyframeTrack('root.position', [0, 1], [0.5, 0, 0.25, 1, 0, 0.75]),
])

async function hipRig(props: Record<string, unknown>, clip = HIP_ROLL): Promise<Game> {
  const scene = sceneOf({ root: { at: [0, 0, 0] }, hips: { at: [0.125, 1, -0.25], parent: 'root' } })
  const { game } = await ready3dGame(undefined, undefined, { models: { load: () => Promise.resolve({ scene, animations: [clip] }) } })
  const saved = JSON.stringify(scene3d([rigEntity('Rig', props)]))
  const reloaded: SceneJson = JSON.parse(saved) as SceneJson
  loadScene(game, reloaded, registryOf({ Model, Animator, StateMachine }))
  await game.assets.ready()
  return game
}

describe('root motion on an authored joint', () => {
  it('loads the selected hips from scene JSON, keeping exact rest X/Z and animated Y without adding the first key offset to travel', async () => {
    const game = await hipRig({ rootBone: 'hips', initialClip: 'roll', clips: { roll: { rootMotion: true } } })
    step(game, 30)

    expect(animatorOf(game).rootBone).toBe('hips')
    expect(animatorOf(game).inspectState().rootBone).toBe('hips')
    expect(positionOf(game)).toEqual([match.closeTo(0.25, 6), 0, match.closeTo(1, 6)])
    const hips = defined(bonesOf(defined(game.find('Rig')))[1])
    expect(hips.position.toArray()).toEqual([0.125, match.closeTo(1.25, 6), -0.25])
  })

  it('preserves the old layer pose and extracts no travel from a layer', async () => {
    const game = await hipRig({ rootBone: 'hips', clips: { layerRoll: { rootMotion: true } }, layers: { full: { bones: ['root'], clip: 'layerRoll' } } }, LAYER_ROLL)
    step(game, 30)

    expect(positionOf(game)).toEqual([0, 0, 0])
    expect(rootOf(game).position.toArray()).toEqual([0.5, 0, 0.25])
    const hips = defined(bonesOf(defined(game.find('Rig')))[1])
    expect(hips.position.toArray()).toEqual([match.closeTo(0.875, 6), match.closeTo(1.25, 6), match.closeTo(1.75, 6)])
  })

})

describe('automatic and invalid rootBone selections', () => {
  it.each([[{}, 'root'], [{ rootBone: '' }, 'root'], [{ rootBone: 'gone' }, null], [{ rootBone: 3 }, null]])('resolves %j to %s without a usable root track', async (selection, bone) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await hipRig({ ...selection, initialClip: 'roll', clips: { roll: { rootMotion: true } } })
    step(game, 30)

    expect(positionOf(game)).toEqual([0, 0, 0])
    expect(animatorOf(game).inspectState()).toMatchObject({ rootBone: bone, rootMotion: { x: 0, z: 0 } })
  })

  it.each(['gone', 3])('does not fall back to the automatic bone when rootBone is %j', async (rootBone) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await rootGame([rigEntity('Rig', { rootBone, initialClip: 'dash', clips: { dash: { rootMotion: true } } })])
    step(game, 30)

    expect(positionOf(game)).toEqual([0, 0, 0])
    expect(rootOf(game).position.z).toBeCloseTo(1, 6)
    expect(animatorOf(game).inspectState()).toMatchObject({ rootBone: null, rootMotion: { x: 0, z: 0 } })
  })
})

describe('the root bone (issue #207)', () => {
  it('is the top of the first skinned mesh’s skeleton, whatever order the skin lists its bones in', () => {
    const top = new THREE.Bone()
    top.name = 'root'
    const hips = new THREE.Bone()
    hips.name = 'hips'
    top.add(hips)
    const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial())
    mesh.bind(new THREE.Skeleton([hips, top]))
    const model = new THREE.Group()
    model.add(mesh, top)

    expect(rootBoneOf(model)).toBe(top)
    expect(rootBoneOf(new THREE.Group())).toBeNull()
  })
})
