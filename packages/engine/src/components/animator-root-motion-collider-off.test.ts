// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import type { Game } from '../game.js'
import type { SceneComponentJson, SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, worldOf } from '../test-physics-3d.js'
import { rigEntity, rigGame, step } from '../test-rig.js'
import { defined } from '../test-support.js'
import { Collider } from './collider.js'
import { Ragdoll } from './ragdoll.js'
import { RigidBody } from './rigid-body.js'

// Issue #573: with its Collider turned off, root motion moves the entity itself.

use3dTestEnvironment()
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** `dash` travels 2 along +z in 1 s; `spin` turns a quarter about +y in 1 s. */
const DASH = new THREE.AnimationClip('dash', 1, [new THREE.VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 0, 2])])
const SPIN = new THREE.AnimationClip('spin', 1, [new THREE.QuaternionKeyframeTrack('root.quaternion', [0, 1], [0, 0, 0, 1, 0, Math.SQRT1_2, 0, Math.SQRT1_2])])

const DASHING = { initialClip: 'dash', clips: { dash: { rootMotion: true } } }
const SPINNING = { initialClip: 'spin', fade: 0, clips: { spin: { rootTurn: true, loop: false } } }

const CAPSULE = { shape: 'capsule', radius: 0.4, height: 1.8, offset: [0, 0.9, 0] }

const BODIES: [string, SceneComponentJson[]][] = [
  ['a kinematic RigidBody', [{ type: 'Collider', props: CAPSULE }, { type: 'RigidBody', props: { type: 'kinematic' } }]],
  ['a dynamic RigidBody', [{ type: 'Collider', props: CAPSULE }, { type: 'RigidBody' }]],
  ['no RigidBody', [{ type: 'Collider', props: CAPSULE }]],
]

function rig(animator: Record<string, unknown>, body: SceneComponentJson[]): SceneEntityJson {
  const entity = rigEntity('Rig', animator)
  return { ...entity, components: [...(entity.components ?? []), ...body] }
}

const wall = (name: string, z: number): SceneEntityJson => ({ name, position: [0, 1, z], components: [{ type: 'Collider', props: { size: [4, 2, 1] } }] })

async function rootGame(entities: SceneEntityJson[]): Promise<Game> {
  const game = await rigGame(entities, { clips: [DASH, SPIN], components: { Collider, RigidBody } })
  await game.assets.ready()
  return game
}

const rigOf = (game: Game) => defined(game.find('Rig'))
const colliderOf = (game: Game): Collider => defined(rigOf(game).get(Collider))

describe.each(BODIES)('root motion of an entity with its Collider off and %s', (_what, body) => {
  it('moves the entity through walls, with no warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await rootGame([FLOOR, wall('Wall', 1.5), rig(DASHING, body)])
    colliderOf(game).enabled = false

    step(game, 60)

    expect(rigOf(game).position.y).toBe(0)
    expect(rigOf(game).position.z).toBeCloseTo(2, 5)
    expect(warn).not.toHaveBeenCalled()
  })

  it('turns the entity', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await rootGame([FLOOR, rig(SPINNING, body)])
    colliderOf(game).enabled = false

    step(game, 61)

    const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(rigOf(game).node.quaternion)
    expect(facing.x).toBeCloseTo(1, 5)
    expect(warn).not.toHaveBeenCalled()
  })
})

it('leaves the body where the clip ended once it is on, and walls stop it again (issue #573)', async () => {
  const game = await rootGame([FLOOR, wall('Near', 1.5), wall('Far', 4.5), rig(DASHING, defined(BODIES[0])[1])])
  colliderOf(game).enabled = false
  step(game, 90)

  colliderOf(game).enabled = true

  expect(worldOf(game).recordOf(rigOf(game))?.body.translation().z).toBeCloseTo(3, 5)
  step(game, 60)
  expect(rigOf(game).position.z).toBeCloseTo(3.6, 1)
})

/** The places of a falling ragdoll whose clip has root motion, with its Collider left on or turned off. */
async function fall(off: boolean): Promise<number[][]> {
  const game = await rootGame([FLOOR, rig(DASHING, defined(BODIES[0])[1])])
  const ragdoll = rigOf(game).add(Ragdoll, { bones: ['root', 'leg.L'].map((bone) => ({ bone, radius: 0.15, height: 0.4 })) })
  step(game, 5)
  expect(ragdoll.goLimp()).toBe(true)
  if (off) colliderOf(game).enabled = false
  return Array.from({ length: 30 }, () => {
    step(game, 1)
    return rigOf(game).position.toArray()
  })
}

it('does not move a falling ragdoll by root motion, its Collider off or on (issue #573)', async () => {
  expect(await fall(true)).toEqual(await fall(false))
})
