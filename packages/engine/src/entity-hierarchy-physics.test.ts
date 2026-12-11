// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { CollisionBody } from './collision-shape.js'
import { Component } from './component.js'
import { Model } from './components/model.js'
import { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { loadScene } from './scene.js'
import type { SolidBodyOptions } from './solid-slope.js'
import { physicsFixture, worldOf } from './test-physics-3d.js'
import { bonesOf, rigEntity, rigGame, step } from './test-rig.js'
import { use3dTestEnvironment } from './test-game-3d.js'
import { makeGame, stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #299, ADR 0050: how a child takes part in collisions and physics,
// and hangs from a bone of its parent's Model.

use3dTestEnvironment()

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Moves its entity by `velocity` (units per second) every Simulation Step. */
class Drift extends Component {
  static override componentName = 'Drift'
  velocity = { x: 0, y: 0, z: 0 }
  override onUpdate(dt: number): void {
    this.entity.position.x += this.velocity.x * dt
    this.entity.position.y += this.velocity.y * dt
    this.entity.position.z += this.velocity.z * dt
  }
}

/** A unit-square body that moving Solids carry, the way a platformer motor opts in (ADR 0042). */
class Rider extends Component {
  static override componentName = 'Rider'
  readonly passThrough = new Set<Solid>()
  getSolidRider(): SolidBodyOptions {
    return { entity: this.entity, body: (): CollisionBody => this.body(), passThrough: this.passThrough }
  }
  private body(): CollisionBody {
    return { x: this.entity.position.x, y: this.entity.position.y, width: 1, height: 1, shape: 'rectangle' }
  }
}

const named = (game: Game, name: string): Entity => defined(game.find(name), name)

describe('a 2D child with a Solid', () => {
  it('moves as a moving Solid: it carries what stands on it', () => {
    const game = makeGame()
    loadScene(game, {
      waicaScene: 3,
      entities: [
        { name: 'Ship', components: [{ type: 'Drift', props: { velocity: { x: 6, y: 0, z: 0 } } }] },
        { name: 'Deck', parent: 'Ship', components: [{ type: 'Solid', props: { width: 4, height: 0.5 } }] },
        { name: 'Hero', position: [0, 0.75], components: [{ type: 'Rider' }] },
      ],
    }, { components: { Drift, Solid, Rider } })
    stepFrame(game)
    stepFrame(game)
    expect(named(game, 'Deck').position.x).toBeCloseTo(0.2, 9)
    expect(named(game, 'Hero').position.x).toBeCloseTo(0.2, 9)
    expect(named(game, 'Hero').position.y).toBeCloseTo(0.75, 9)
  })
})

describe('a 3D child with a Collider', () => {
  const platform = { name: 'Platform', components: [{ type: 'Drift', props: { velocity: { x: 6, y: 0, z: 0 } } }] }

  it('without a Rigid Body: its fixed body is put where its parent carried it', async () => {
    const { game, step: steps } = await physicsFixture([
      platform,
      { name: 'Zone', parent: 'Platform', position: [0, 1, 0], components: [{ type: 'Collider', props: { sensor: true } }] },
    ], { components: { Drift } })
    steps(10)
    const zone = named(game, 'Zone')
    expect(zone.position.x).toBeCloseTo(1, 9)
    const body = defined(worldOf(game).recordOf(zone)).body.translation()
    expect([body.x, body.y, body.z].map((value) => Number(value.toFixed(4)))).toEqual([1, 1, 0])
  })

  it('with a Rigid Body: Rapier owns its pose, so its parent does not carry it', async () => {
    const { game, step: steps } = await physicsFixture([
      platform,
      { name: 'Crate', parent: 'Platform', position: [0, 5, 0], components: [{ type: 'Collider' }, { type: 'RigidBody' }] },
    ], { components: { Drift } })
    steps(30)
    const crate = named(game, 'Crate')
    expect(crate.parent?.name).toBe('Platform')
    expect(crate.position.x).toBeCloseTo(0, 6)
    expect(crate.position.y).toBeLessThan(5)
  })
})

/** The rig's left leg, three's name for the glTF node `leg.L` (which drops the dot). */
const legOf = (rig: Entity): THREE.Bone => defined(bonesOf(rig)[1], 'leg.L')

/** Where `local` lands in the bone's frame: its world position and rotation, the entity's scale. */
function expectedAt(rig: Entity, local: THREE.Vector3): number[] {
  const bone = legOf(rig)
  bone.updateWorldMatrix(true, false)
  const position = new THREE.Vector3()
  const rotation = new THREE.Quaternion()
  bone.matrixWorld.decompose(position, rotation, new THREE.Vector3())
  return local.clone().multiply(rig.scale).applyQuaternion(rotation).add(position).toArray().map((v) => Number(v.toFixed(5)))
}

const round = (entity: Entity): number[] => entity.position.toArray().map((v) => Number(v.toFixed(5)))

describe('a child hanging from a bone of its parent’s Model', () => {
  it('follows the bone as the clip moves it, by its glTF name', async () => {
    const game = await rigGame([
      { ...rigEntity('Rig', { initialClip: 'walk' }), position: [2, 0, 0] },
      { name: 'Boot', parent: 'Rig', bone: 'leg.L', position: [0, -0.5, 0] },
    ])
    await game.assets.ready()
    const rig = named(game, 'Rig')
    const boot = named(game, 'Boot')
    expect(boot.bone).toBe('leg.L')
    step(game, 1)
    expect(round(boot)).toEqual(expectedAt(rig, new THREE.Vector3(0, -0.5, 0)))
    const before = round(boot)
    step(game, 12)
    expect(round(boot)).toEqual(expectedAt(rig, new THREE.Vector3(0, -0.5, 0)))
    expect(round(boot)).not.toEqual(before)
  })

})

describe('a child hanging from a bone, before and beside the glTF', () => {
  it('hangs from the parent itself until the Model has loaded', async () => {
    const game = await rigGame([
      { ...rigEntity('Rig'), position: [2, 0, 0] },
      { name: 'Boot', parent: 'Rig', bone: 'legL', position: [0, -0.5, 0] },
    ])
    expect(round(named(game, 'Boot'))).toEqual([2, -0.5, 0])
    await game.assets.ready()
    step(game, 1)
    expect(round(named(game, 'Boot'))).toEqual(expectedAt(named(game, 'Rig'), new THREE.Vector3(0, -0.5, 0)))
  })

  it('takes the parent entity’s scale, never the glTF’s own', async () => {
    const game = await rigGame([
      { ...rigEntity('Rig'), scale: [2, 2, 2] },
      { name: 'Boot', parent: 'Rig', bone: 'leg.L', position: [0, -0.5, 0] },
    ])
    await game.assets.ready()
    // An armature exported in centimetres carries a 0.01 scale of its own.
    const root = defined(defined(named(game, 'Rig').get(Model)).handle).root
    root.scale.setScalar(0.01)
    step(game, 1)
    expect(named(game, 'Boot').scale.toArray()).toEqual([2, 2, 2])
    expect(round(named(game, 'Boot'))).toEqual(expectedAt(named(game, 'Rig'), new THREE.Vector3(0, -0.5, 0)))
  })
})
