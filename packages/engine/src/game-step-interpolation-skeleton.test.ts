// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { GltfModelBackend } from './assets/model-backend.js'
import { flush } from './assets/test-helpers.js'
import { Component } from './component.js'
import { Animator } from './components/animator.js'
import { Collider } from './components/collider.js'
import { Ragdoll } from './components/ragdoll.js'
import { RigidBody } from './components/rigid-body.js'
import { Model } from './components/model.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import type { GameOptions } from './game-options.js'
import type { SceneEntityJson } from './scene.js'
import { StateMachine } from './state/state-machine.js'
import { StepMotion } from './step-motion.js'
import { bonesOf, RIG_URL, rigEntity, serveRig } from './test-rig.js'
import { drawnMeshes } from './test-sprite-batches.js'
import { MOMENTS, Once, once, useStepInterpolationEnvironment } from './test-step-interpolation.js'
import { between, driftOf, EXACT, gap, onDraw, play3d, poseIn, poseOf, within, type Frame3d, type Pose } from './test-step-interpolation-3d.js'
import { defined } from './test-support.js'
import { assemblyOf, CAPSULE, WALK_BODY } from './physics-3d/test-ragdolls.js'

// Issue #469, ADR 0074: with GameOptions.interpolate, the skeleton of an
// animated Model in view is drawn between its last two poses, and only the
// picture knows. The entities and the camera are in
// game-step-interpolation-3d.test.ts.

useStepInterpolationEnvironment()

afterEach(() => {
  vi.restoreAllMocks()
})

/** The game's own code on a bone: it turns the rig's root from 170 to -170 degrees and back, a step each. */
class Twister extends Component {
  static override componentName = 'Twister'
  static override updateAfter: readonly string[] = ['Animator']
  override onUpdate(): void {
    const { rotation } = defined(bonesOf(this.entity)[0])
    rotation.y = THREE.MathUtils.degToRad(rotation.y > 0 ? -170 : 170)
  }
}

/** A frame, and the rig's root and legs in it. */
interface PoseFrame {
  readonly entities: Frame3d
  /** How many Simulation Steps had run. */
  readonly step: number
  /** The bones while it was drawn, and as the game reads them after it. */
  readonly drawn: readonly Pose[]
  readonly read: readonly Pose[]
  /** What the last step left, and the one before it. */
  readonly last: readonly Pose[]
  readonly before: readonly Pose[]
}

interface Stage {
  readonly game: Game
  readonly hero: Entity
  readonly animator: Animator
  readonly frames: (count: number) => PoseFrame[]
}

/** The rig, walking and turning in front of the camera. Its `Once` runs after its Animator: updates with no constraint go by name. */
function heroWith(animator: Record<string, unknown> = {}): SceneEntityJson {
  const { name, components } = rigEntity('Hero', { initialClip: 'walk', ...animator })
  const mover = { type: 'Mover', props: { move: [0.05, 0, 0.02], turn: 0.1 } }
  return { name, components: [...defined(components), mover, { type: 'Twister' }, { type: 'Once' }] }
}

/** The rig playing a clip where it stands, as an idle character: only its bones move. */
const STANDING: SceneEntityJson = rigEntity('Hero', { initialClip: 'walk' })

const BOOT: SceneEntityJson = { name: 'Boot', parent: 'Hero', bone: 'leg.L', position: [0, -0.5, 0] }

/** As three does the first time it draws a skinned mesh: the fake renderer draws nothing. */
function measureSpheres(game: Game): void {
  for (const mesh of drawnMeshes(game)) {
    if (mesh.frustumCulled && mesh instanceof THREE.SkinnedMesh && mesh.boundingSphere === null) mesh.computeBoundingSphere()
  }
}

async function open(entities: SceneEntityJson[], options: Partial<GameOptions> = {}): Promise<Stage> {
  serveRig()
  const show = await play3d({ entities }, { Model, Animator, StateMachine, Once, Twister, Collider, RigidBody, Ragdoll }, { models: new GltfModelBackend(), ...options })
  const { game } = show
  await game.assets.ready()
  const hero = defined(game.find('Hero'))
  const read = (): Pose[] => bonesOf(hero).map(poseOf)
  let [before, last] = [read(), read()]
  let drawn = last
  let step = 0
  game.onUpdate(() => {
    ;[before, last] = [last, read()]
    step += 1
  })
  onDraw(() => {
    measureSpheres(game)
    drawn = read()
  })
  const nextFrame = (): PoseFrame => {
    const entities = defined(show.frames(1)[0])
    return { entities, step, drawn, read: read(), last, before }
  }
  return { game, hero, animator: defined(hero.get(Animator)), frames: (count) => Array.from({ length: count }, nextFrame) }
}

const numbersOf = (poses: readonly Pose[]): number[][] => poses.map(({ position, quaternion }) => [...position.toArray(), ...quaternion.toArray()])
const isSame = (a: readonly Pose[], b: readonly Pose[]): boolean => JSON.stringify(numbersOf(a)) === JSON.stringify(numbersOf(b))

/** How far each bone went in the last step of the frame. */
const travelsOf = ({ before, last }: PoseFrame): number[] => last.map((pose, index) => gap(defined(before[index]), pose))

/**
 * The steps whose frames drew the pose as it stands, and the ones whose frames drew each bone between its two poses.
 * No frame may do anything else, and a step that is in both lists did both.
 */
function stepsDrawn(shown: readonly PoseFrame[]): { exact: number[]; between: number[] } {
  const [exact, mixed] = [new Set<number>(), new Set<number>()]
  for (const { step, drawn, read, before, last, entities: { fraction } } of shown) {
    if (isSame(drawn, read)) {
      exact.add(step)
      continue
    }
    mixed.add(step)
    for (const [index, pose] of drawn.entries()) {
      expect(gap(pose, between(defined(before[index]), defined(last[index]), fraction))).toBeLessThan(EXACT)
    }
  }
  return { exact: [...exact], between: [...mixed] }
}

/** Frames enough for step 12 to be the last one, with one more frame to draw before step 13. */
const TO_STEP_12 = 31
/** From there to step 17. */
const TO_STEP_17 = 12

it('draws each bone between its last two poses, the short way, one that the game turns by code too', async () => {
  const { frames } = await open([heroWith()])
  frames(6)

  const shown = frames(24)

  expect(stepsDrawn(shown).exact).toEqual([])
  for (const frame of shown) for (const travel of travelsOf(frame)) expect(travel).toBeGreaterThan(0.01)
  const { drawn, before, last } = defined(shown.find(({ entities }) => Math.abs(entities.fraction - 0.5) < EXACT), 'a frame halfway')
  const [root, leg] = [before, drawn, last].reduce<Pose[][]>((bones, poses) => bones.map((bone, index) => [...bone, defined(poses[index])]), [[], []])
  const halves = ([from, half, to]: Pose[] = []): number[] => [gap(defined(from), defined(half)), gap(defined(half), defined(to))]
  // 20 degrees over half a turn, and 2.5 of the walk's swing.
  for (const angle of halves(root)) expect(THREE.MathUtils.radToDeg(angle)).toBeCloseTo(10, 4)
  for (const angle of halves(leg)) expect(THREE.MathUtils.radToDeg(angle)).toBeCloseTo(1.25, 2)
})

/** Every number a game can read of the hero's bones and of its boot. */
function readingOf({ game, hero, animator }: Stage): unknown[] {
  const boot = defined(game.find('Boot'))
  const nodes = [...bonesOf(hero), boot.node].map(({ position, quaternion, rotation, matrixWorld }) =>
    [position.toArray(), quaternion.toArray(), rotation.toArray(), matrixWorld.toArray()])
  return [nodes, boot.position.toArray(), animator.inspectState().poseHash]
}

/** What a game reads at the end of each step, in each `onFrame` and after each draw, and how many frames drew another pose. */
async function readingsWith(interpolate: boolean, character = heroWith()): Promise<{ readings: unknown[]; posedApart: number }> {
  const stage = await open([character, BOOT], { interpolate })
  const readings: unknown[] = []
  const read = (): unknown => readings.push(readingOf(stage))
  stage.game.onUpdate(read)
  stage.game.onFrame(read)
  let posedApart = 0
  for (let count = 0; count < 60; count += 1) {
    const frame = defined(stage.frames(1)[0])
    read()
    expect(isSame(frame.read, frame.last)).toBe(true)
    if (!isSame(frame.drawn, frame.last)) posedApart += 1
  }
  return { readings, posedApart }
}

it.each([
  { who: 'a character that moves', character: heroWith() },
  { who: 'one that stands and moves its bones alone', character: STANDING },
])('leaves every pose the game reads of $who as it is without the option, which draws the last step’s, bit by bit', async ({ character }) => {
  const off = await readingsWith(false, character)
  const on = await readingsWith(true, character)

  expect(on.readings).toEqual(off.readings)
  expect(new Set(off.readings.map((reading) => JSON.stringify(reading))).size).toBeGreaterThan(20)
  expect(off.posedApart).toBe(0)
  expect(on.posedApart).toBeGreaterThan(50)
})

it('draws what hangs from a bone in the drawn hand, and puts it back in the exact one', async () => {
  const { game, hero, frames } = await open([heroWith(), BOOT])
  const [leg, boot] = [defined(bonesOf(hero)[1]), defined(game.find('Boot'))]
  frames(6)
  let held: Pose = poseOf(boot.node)
  onDraw(() => {
    const hand: Pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
    leg.matrixWorld.decompose(hand.position, hand.quaternion, new THREE.Vector3())
    held = within(hand, boot.node)
  })
  const inHand: Pose = { position: new THREE.Vector3(0, -0.5, 0), quaternion: new THREE.Quaternion() }
  const lags: number[] = []

  for (let count = 0; count < 24; count += 1) {
    const { entities } = defined(frames(1)[0])
    expect(gap(held, inHand)).toBeLessThan(EXACT)
    expect(poseOf(boot.node)).toEqual(poseIn(entities.last, 'Boot'))
    lags.push(gap(poseIn(entities.drawn, 'Boot'), poseIn(entities.last, 'Boot')))
  }
  expect(Math.min(...lags)).toBeGreaterThan(0.01)
})

/** Between frames, so before the next step. */
const atOnce = (_game: Game, work: () => void): void => work()
const jump = (animator: Animator): void => animator.play('jump')
const kick = (animator: Animator): void => animator.playLayer('kick', 'jump')
const stopKick = (animator: Animator): void => animator.stopLayer('kick')

/** What makes the pose jump, and the step that it jumps in. */
const CUTS = [
  { cut: 'a clip with no fade', props: { clips: { jump: { fade: 0 } } }, act: jump, when: atOnce, at: 13 },
  { cut: 'a clip asked for when the Animator had already stepped', props: { clips: { jump: { fade: 0 } } }, act: jump, when: once, at: 14 },
  { cut: 'a finished one-shot that starts over', props: { initialClip: 'jump', clips: { jump: { loop: false, speed: 6, fade: 0.5 } } }, act: jump, when: atOnce, at: 13 },
  { cut: 'a layer with no fade', props: { layers: { kick: { bones: ['leg.R'] } }, clips: { jump: { fade: 0 } } }, act: kick, when: atOnce, at: 13 },
  {
    // Every clip of the rig starts in the same pose, so what an additive one adds is only seen to jump when it stops.
    cut: 'an additive layer that stops with no fade',
    props: { fade: 0, layers: { kick: { mode: 'additive', bones: ['leg.R'], clip: 'jump' } }, clips: { jump: { speed: 2 } } },
    act: stopKick,
    when: atOnce,
    at: 13,
  },
]

describe('a pose that does not follow from the one before is drawn as it is', () => {
  it.each(MOMENTS)('when the entity teleports, $moment', async ({ moment, when }) => {
    const { game, hero, frames } = await open([heroWith()])
    frames(TO_STEP_12)

    when(game, () => hero.markTeleport())

    // Between frames, the step that ran is not drawn in between any more either.
    const exact = moment === 'between frames' ? [12, 13] : [13]
    expect(stepsDrawn(frames(TO_STEP_17))).toEqual({ exact, between: [12, 13, 14, 15, 16, 17].filter((step) => !exact.includes(step)) })
  })

  it.each(CUTS)('when it comes from $cut, and the entity goes on', async ({ props, act, when, at }) => {
    const { game, animator, frames } = await open([heroWith(props)])
    frames(TO_STEP_12)

    when(game, () => act(animator))
    const shown = frames(TO_STEP_17)

    expect(stepsDrawn(shown)).toEqual({ exact: [at], between: [12, 13, 14, 15, 16, 17].filter((step) => step !== at) })
    const [, ...legs] = travelsOf(defined(shown.find(({ step }) => step === at)))
    expect(Math.max(...legs)).toBeGreaterThan(0.4)
    for (const { entities } of shown) {
      const { drift, travel } = driftOf(entities, 'Hero')
      expect(drift).toBeLessThan(EXACT)
      expect(travel).toBeGreaterThan(0.1)
    }
  })

  it('when its Model is built again, until the second step of the new skeleton', async () => {
    const { game, hero, frames } = await open([heroWith()])
    frames(TO_STEP_12)

    defined(hero.get(Model)).src = RIG_URL
    await game.assets.ready()
    // The Animator sees the new skeleton on step 13, and builds over it before step 14.
    const shown = frames(2)
    await flush()
    shown.push(...frames(TO_STEP_17 - 2))

    expect(stepsDrawn(shown)).toEqual({ exact: [12, 13, 14], between: [15, 16, 17] })
  })
})

it('goes on between the poses of a clip that fades in', async () => {
  const { animator, frames } = await open([heroWith()])
  frames(TO_STEP_12)
  animator.play('jump')
  expect(stepsDrawn(frames(TO_STEP_17)).exact).toEqual([])
})

it('goes on between the two poses of a clip that the game moves to another second, with no cut (issue #562)', async () => {
  const { animator, frames } = await open([heroWith()])
  frames(TO_STEP_12)

  animator.setClipTime(0.75)
  const shown = frames(TO_STEP_17)

  expect(stepsDrawn(shown).exact).toEqual([])
  const [, ...legs] = travelsOf(defined(shown.find(({ step }) => step === 13)))
  expect(Math.max(...legs)).toBeGreaterThan(0.4)
})

it('draws a bone that the game turns over a held clip between its two turns (issue #566)', async () => {
  const { game, animator, frames } = await open([STANDING])
  animator.setClipTime(0.2)
  let angle = 0
  game.onUpdate(() => {
    angle += 0.2
    animator.setBoneTurn('leg.L', [0, 0, angle])
  })
  frames(6)

  const shown = frames(24)

  expect(stepsDrawn(shown).exact).toEqual([])
  const { drawn, before, last } = defined(shown.find(({ entities }) => Math.abs(entities.fraction - 0.5) < EXACT), 'a frame halfway')
  const [from, half, to] = [before, drawn, last].map((poses) => defined(poses[1]))
  expect(gap(defined(from), defined(half))).toBeCloseTo(0.1, 4)
  expect(gap(defined(half), defined(to))).toBeCloseTo(0.1, 4)
})

it('interpolates a ragdoll only for drawing and cuts back to animation on recovery', async () => {
  const character = { ...STANDING, position: [0, 2, 0] as [number, number, number], components: [...defined(STANDING.components), ...WALK_BODY] }
  const { game, hero, animator, frames } = await open([character])
  frames(6)
  const pose = animator.inspectState().poseHash
  const ragdoll = hero.add(Ragdoll, { bones: ['leg.L', 'root'].map((bone) => ({ bone, ...CAPSULE })) })
  expect(ragdoll.goLimp()).toBe(true)
  assemblyOf(game, 'Hero').root.record.body.setAngvel({ x: 1, y: 1, z: 0 }, true)
  const falling = frames(15)
  expect(stepsDrawn(falling).between.length).toBeGreaterThan(0)
  for (const frame of falling) expect(isSame(frame.last, frame.read)).toBe(true)
  expect(ragdoll.recover()).toBe(true)
  expect(animator.inspectState().poseHash).toBe(pose)
})

describe('a character out of sight', () => {
  it.each([
    { how: 'hidden', leave: (hero: Entity) => { hero.node.visible = false }, comeBack: (hero: Entity) => { hero.node.visible = true } },
    { how: 'out of the view', leave: (hero: Entity) => { hero.position.x = 1000 }, comeBack: (hero: Entity) => { hero.position.x = 0 } },
  ])('is neither measured nor posed while $how, and goes on between two poses from the first step back', async ({ leave, comeBack }) => {
    const { hero, frames } = await open([heroWith()])
    frames(TO_STEP_12)
    const begin = vi.spyOn(StepMotion.prototype, 'begin')

    leave(hero)
    expect(stepsDrawn(frames(TO_STEP_17))).toEqual({ exact: [13, 14, 15, 16, 17], between: [12] })
    // Five steps of the entity and of the camera, and of no bone.
    expect(begin).toHaveBeenCalledTimes(10)

    comeBack(hero)
    expect(stepsDrawn(frames(12))).toEqual({ exact: [17], between: [18, 19, 20, 21, 22] })
  })

  it('from the start is drawn as it stands in its first step in view, and in between from the next', async () => {
    const { hero, frames } = await open([heroWith()])
    hero.node.visible = false
    frames(TO_STEP_12)

    hero.node.visible = true

    expect(stepsDrawn(frames(TO_STEP_17))).toEqual({ exact: [12, 13], between: [14, 15, 16, 17] })
  })

  it('counts as seen when three does not cull its meshes', async () => {
    const { game, hero, frames } = await open([heroWith()])
    hero.position.x = 1000
    for (const mesh of drawnMeshes(game)) mesh.frustumCulled = false
    frames(TO_STEP_12)

    expect(stepsDrawn(frames(TO_STEP_17)).exact).toEqual([])
  })
})
