// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { GltfModelBackend } from './assets/model-backend.js'
import { Component } from './component.js'
import { Animator } from './components/animator.js'
import { Collider } from './components/collider.js'
import { Model } from './components/model.js'
import { RigidBody } from './components/rigid-body.js'
import { SpotLight } from './components/spot-light.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { RUNTIME_BRIDGE_SYMBOL, type RuntimeBridge } from './runtime-bridge.js'
import type { SceneEntityJson } from './scene.js'
import { StateMachine } from './state/state-machine.js'
import { bonesOf, rigEntity, serveRig } from './test-rig.js'
import { atStepEnd, useStepInterpolationEnvironment } from './test-step-interpolation.js'
import { between, driftOf, EXACT, gap, onDraw, play3d, poseIn, poseOf, within, type Frame3d, type Pose, type Show3d } from './test-step-interpolation-3d.js'
import { defined } from './test-support.js'

// Issue #464, ADR 0071: with GameOptions.interpolate, a 3D frame is drawn
// between the last two Simulation Steps, and only the picture knows. The
// camera, and what cuts instead of sweeping, are in
// game-step-interpolation-3d-camera.test.ts.

useStepInterpolationEnvironment()

afterEach(() => {
  Reflect.deleteProperty(globalThis, RUNTIME_BRIDGE_SYMBOL)
})

const mover = (props: Record<string, unknown>): { type: string; props: Record<string, unknown> } => ({ type: 'Mover', props })

/** Turned by its angles, which go past a quarter turn, by its quaternion, and not at all. */
const MOVERS: SceneEntityJson[] = [
  { name: 'Angles', position: [1, 2, 3], components: [mover({ move: [0.3, 0.1, -0.5], turn: 0.4 })] },
  { name: 'Quaternion', rotation: [20, 0, 40], components: [mover({ move: [0, 0, 0.7], turn: 0.3, axis: [1, 2, -1] })] },
  { name: 'Turret', position: [-2, 0, 0], components: [mover({ turn: -0.2 })] },
  { name: 'Slider', position: [0, 0, 4], rotation: [0, 120, 0], components: [mover({ move: [0, 0, 0.2] })] },
]

it('draws an entity between the last two steps, in its position, z too, and in its rotation', async () => {
  const { frames } = await play3d({ entities: MOVERS })
  frames(6)

  const shown = frames(24)

  for (const frame of shown) {
    for (const { name } of MOVERS) {
      const { drift, travel } = driftOf(frame, name)
      expect(drift).toBeLessThan(EXACT)
      expect(travel).toBeGreaterThan(0.1)
    }
  }
  const { drawn, before, last } = defined(shown.find(({ fraction }) => Math.abs(fraction - 0.5) < EXACT), 'a frame halfway')
  const [from, half, to] = [before, drawn, last].map((poses) => poseIn(poses, 'Angles'))
  expect(defined(half).position.z).toBeCloseTo((defined(from).position.z + defined(to).position.z) / 2, 9)
  expect(defined(half).quaternion.angleTo(defined(to).quaternion)).toBeCloseTo(0.2, 6)
})

/** Turns from 170 to -170 degrees and back, a step each. */
class Swinger extends Component {
  static override componentName = 'Swinger'
  override onUpdate(): void {
    const { rotation } = this.entity.node
    rotation.y = THREE.MathUtils.degToRad(rotation.y > 0 ? -170 : 170)
  }
}

it('turns the short way, over half a turn', async () => {
  const { frames } = await play3d({ entities: [{ name: 'Door', components: [{ type: 'Swinger' }] }] }, { Swinger })
  frames(6)
  const halfTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)

  for (const { drawn, fraction } of frames(24)) {
    const angle = THREE.MathUtils.radToDeg(poseIn(drawn, 'Door').quaternion.angleTo(halfTurn))
    expect(angle).toBeCloseTo(10 * Math.abs(1 - 2 * fraction), 4)
  }
})

/** Movers, children of theirs that move or not, and a crate that Rapier drops from one of them. */
const YARD: SceneEntityJson[] = [
  ...MOVERS,
  { name: 'Lamp', parent: 'Angles', position: [1, 0.5, -1], rotation: [0, 30, 0] },
  { name: 'Wheel', parent: 'Quaternion', position: [0, 1, 0], components: [mover({ move: [0, 0.1, 0.2], turn: 0.5, axis: [0, 0, 1] })] },
  { name: 'Bolt', parent: 'Wheel', position: [0.2, 0, 0] },
  { name: 'Crate', parent: 'Slider', position: [0, 5, 0], components: [{ type: 'Collider' }, { type: 'RigidBody' }] },
]

/** Every number a game can read of an object. */
const numbersOf = ({ position, quaternion, rotation, matrixWorld }: THREE.Object3D): unknown[] =>
  [position.toArray(), quaternion.toArray(), rotation.toArray(), matrixWorld.toArray()]

function readingsOf(game: Game): unknown[] {
  const entities = game.entities.map(({ name, node, local }) => [name, numbersOf(node), local && [local.position.toArray(), local.quaternion.toArray()]])
  return [entities, numbersOf(game.camera), game.camera.matrixWorldInverse.toArray()]
}

/** What the game reads after each frame of a run, shaken and with the camera orbiting a mover. */
async function readingsWith(interpolate: boolean): Promise<unknown[]> {
  const camera = { kind: 'perspective' as const, follow: 'Angles', yaw: 130 }
  const { game, frames } = await play3d({ entities: YARD, camera }, { Collider, RigidBody }, { interpolate })
  game.cameraEffects.shake({ intensity: 0.5, seconds: 0.5 })
  return Array.from({ length: 96 }, () => {
    frames(1)
    return readingsOf(game)
  })
}

it('leaves every number the game reads as it is without the option, bit by bit', async () => {
  const off = await readingsWith(false)
  expect(new Set(off.map((readings) => JSON.stringify(readings))).size).toBeGreaterThan(30)
  expect(await readingsWith(true)).toEqual(off)
})

/** Whether every frame draws the entities and the camera on the last step, moving meanwhile. */
function expectLastStep({ frames }: Show3d): void {
  const shown = frames(24)
  for (const { drawn, last, fraction } of shown) {
    expect(drawn).toEqual(last)
    expect(fraction).toBe(1)
  }
  const [first, end] = [defined(shown[0]), defined(shown.at(-1))]
  for (const name of ['Angles', 'camera']) expect(gap(poseIn(first.drawn, name), poseIn(end.drawn, name))).toBeGreaterThan(1)
}

const FOLLOWED = { entities: MOVERS, camera: { kind: 'perspective' as const, follow: 'Angles' } }

describe('the last step exactly', () => {
  it.each([
    { where: 'without the option', options: { interpolate: false }, editing: false },
    { where: 'in the editor’s edit mode', options: {}, editing: true },
  ])('is drawn $where', async ({ options, editing }) => {
    const show = await play3d(FOLLOWED, {}, options)
    show.game.editing = editing
    show.frames(6)
    expectLastStep(show)
  })

  it('is drawn in a Run Session', async () => {
    const registered: RuntimeBridge[] = []
    Object.defineProperty(globalThis, RUNTIME_BRIDGE_SYMBOL, {
      configurable: true,
      value: { protocolVersion: 1, register: (bridge: RuntimeBridge) => registered.push(bridge), unregister: () => {} },
    })
    const show = await play3d(FOLLOWED)
    defined(registered[0]).control({ operation: 'resume' })
    show.frames(6)
    expectLastStep(show)
  })
})

describe('a child', () => {
  it.each([
    { parent: 'still', props: {} },
    { parent: 'moving', props: { move: [0.4, 0, 0.3], turn: 0.3, axis: [1, 1, 0] } },
  ])('is drawn on its own way in the drawn frame of a $parent parent', async ({ props }) => {
    const { frames } = await play3d({
      entities: [
        { name: 'Cart', components: [mover(props)] },
        { name: 'Wheel', parent: 'Cart', position: [1, 0.5, -1], components: [mover({ move: [0, 0.1, 0.2], turn: 0.5, axis: [0, 0, 1] })] },
        { name: 'Bolt', parent: 'Wheel', position: [0.2, 0, 0] },
      ],
    })
    frames(6)
    const inCart = (poses: Frame3d['drawn']): Pose => within(poseIn(poses, 'Cart'), poseIn(poses, 'Wheel'))
    const bolted: Pose = { position: new THREE.Vector3(0.2, 0, 0), quaternion: new THREE.Quaternion() }

    for (const frame of frames(24)) {
      const { drawn, before, last, fraction } = frame
      expect(driftOf(frame, 'Cart').drift).toBeLessThan(EXACT)
      expect(gap(inCart(drawn), between(inCart(before), inCart(last), fraction))).toBeLessThan(EXACT)
      expect(gap(inCart(before), inCart(last))).toBeGreaterThan(0.5)
      expect(gap(within(poseIn(drawn, 'Wheel'), poseIn(drawn, 'Bolt')), bolted)).toBeLessThan(EXACT)
    }
  })

  it('with a Rigid Body is drawn where Rapier takes it, whatever its parent does', async () => {
    const { frames } = await play3d({ entities: YARD }, { Collider, RigidBody })
    frames(48)
    for (const frame of frames(24)) {
      const { drift, travel } = driftOf(frame, 'Crate')
      expect(drift).toBeLessThan(EXACT)
      expect(travel).toBeGreaterThan(0.01)
    }
  })
})

/** Takes the Rigid Body out of its entity, as `Entity.destroy` does with each component. */
function dropBody(entity: Entity): void {
  const body = defined(entity.get(RigidBody))
  body.onDestroy()
  entity.components.splice(entity.components.indexOf(body), 1)
}

// Its motion is measured in the world with a Rigid Body and in its parent's frame without one.
it.each([
  { change: 'gets a Rigid Body', body: [], work: (crate: Entity): unknown => crate.add(RigidBody) },
  { change: 'loses its Rigid Body', body: [{ type: 'RigidBody' }], work: dropBody },
])('never draws a child further back than its last step when it $change in one', async ({ body, work }) => {
  const { game, frames } = await play3d({
    entities: [
      { name: 'Cart', position: [20, 0, 0], rotation: [0, 90, 0], components: [mover({ move: [0.3, 0, 0] })] },
      { name: 'Crate', parent: 'Cart', position: [0, 2, 0], components: [{ type: 'Collider' }, ...body] },
    ],
  }, { Collider, RigidBody })
  frames(12)
  const crate = defined(game.find('Crate'))

  atStepEnd(game, () => work(crate))
  const shown = frames(12)

  expect(crate.has(RigidBody)).toBe(body.length === 0)
  for (const frame of shown) {
    expect(gap(poseIn(frame.drawn, 'Crate'), poseIn(frame.last, 'Crate'))).toBeLessThan(driftOf(frame, 'Crate').travel + EXACT)
  }
})

describe('what hangs from a bone', () => {
  /** A rig that walks with a boot on its left leg, its glb loaded. */
  async function booted(animator: Record<string, unknown>): Promise<Show3d> {
    serveRig()
    const rig = rigEntity('Rig', animator)
    const show = await play3d({
      entities: [
        { ...rig, components: [...defined(rig.components), mover({ move: [0.3, 0, 0.2], turn: 0.2 })] },
        { name: 'Boot', parent: 'Rig', bone: 'leg.L', position: [0, -0.5, 0] },
      ],
    }, { Model, Animator, StateMachine }, { models: new GltfModelBackend() })
    await show.game.assets.ready()
    show.frames(12)
    return show
  }

  // The pose is the last step's here, as three has not drawn the Model; game-step-interpolation-skeleton.test.ts has the ones in between.
  it('is drawn on the bone', async () => {
    const { game, frames } = await booted({ initialClip: 'walk' })
    const [bone, boot] = [defined(bonesOf(defined(game.find('Rig')))[1]), defined(game.find('Boot'))]
    const apart: number[] = []
    onDraw(() => {
      const leg: Pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
      bone.matrixWorld.decompose(leg.position, leg.quaternion, new THREE.Vector3())
      leg.position.add(new THREE.Vector3(0, -0.5, 0).applyQuaternion(leg.quaternion))
      apart.push(gap(poseOf(boot.node), leg))
    })

    for (const frame of frames(24)) expect(driftOf(frame, 'Rig').drift).toBeLessThan(EXACT)
    expect(apart).toHaveLength(24)
    expect(Math.max(...apart)).toBeLessThan(EXACT)
  })

  it('does not slide when it passes to another bone of the same parent, where it stands', async () => {
    const { game, frames } = await booted({})
    const [rig, boot] = [defined(game.find('Rig')), defined(game.find('Boot'))]
    const stood = within(rig.node, boot.node)

    atStepEnd(game, () => boot.attach(rig, { bone: 'leg.R' }))
    const shown = frames(12)

    expect(boot.bone).toBe('leg.R')
    for (const { drawn } of shown) expect(gap(within(poseIn(drawn, 'Rig'), poseIn(drawn, 'Boot')), stood)).toBeLessThan(EXACT)
  })
})

it('shines a light from where its entity is drawn, and where that one faces', async () => {
  const { game, frames } = await play3d({
    entities: [{ name: 'Lighthouse', components: [mover({ move: [0.2, 0, 0], turn: 0.3 }), { type: 'SpotLight', props: { direction: [1, 0, 0] } }] }],
  }, { SpotLight })
  const light = defined(defined(defined(game.find('Lighthouse')).get(SpotLight)).light)
  let beam = { from: new THREE.Vector3(), toward: new THREE.Vector3() }
  onDraw(() => {
    const from = light.getWorldPosition(new THREE.Vector3())
    beam = { from, toward: light.target.getWorldPosition(new THREE.Vector3()).sub(from) }
  })
  frames(6)

  for (let count = 0; count < 24; count += 1) {
    const [frame] = frames(1)
    const { position, quaternion } = poseIn(defined(frame).drawn, 'Lighthouse')
    expect(driftOf(defined(frame), 'Lighthouse').drift).toBeLessThan(EXACT)
    expect(beam.from.distanceTo(position)).toBeLessThan(EXACT)
    expect(beam.toward.distanceTo(new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion))).toBeLessThan(EXACT)
  }
})
