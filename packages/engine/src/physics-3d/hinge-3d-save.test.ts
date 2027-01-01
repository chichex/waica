// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from '../component.js'
import { RigidBody } from '../components/rigid-body.js'
import { MemorySaveBackend } from '../saves/save-backend.js'
import { scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { physicsFixture, worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { ballOf, CHAIN, door, gapOf, live, revoluteOf, ZERO_GRAVITY } from './test-hinges.js'
import { anchorFile, beforeChainStep, chainSaveFixture, linkStates, topFile } from './test-ball-saves.js'
import { box } from './test-character-overlap.js'
import type { HingeState } from './hinge-state.js'
import type { SaveValue } from '../saves/save-file.js'
import { boxFile, modelled, modelledFixture, ShapedModels } from './test-model-collider.js'

use3dTestEnvironment()

function launch(fixture: PhysicsFixture): void {
  const { body } = live(fixture)
  const at = body.translation()
  body.applyImpulseAtPoint({ x: 0, y: 0, z: -3 }, { ...at, x: at.x + 0.8 }, true)
  fixture.step(12)
}

const modelAnchor = boxFile([0.1, 2, 0.1])

async function saveFixture(backend: MemorySaveBackend, hold: boolean) {
  const models = new ShapedModels()
  if (hold) models.hold(modelAnchor)
  const frame = modelled('Frame', modelAnchor, { shape: 'hull', position: [0, 1.15, 0] })
  const fixture = await modelledFixture([], { models, game: { saves: { backend } } })
  const scene = { ...scene3d([frame, door({ hingeTarget: 'Frame' })]), simulation: ZERO_GRAVITY }
  fixture.game.registerSceneCatalog({ scenes: { room: scene }, registry: fixture.registry })
  return fixture
}

function atIntegration(fixture: PhysicsFixture): () => HingeState {
  const world = worldOf(fixture.game)
  const reorder = world.inOrderOf.bind(world)
  let before: HingeState | undefined
  vi.spyOn(world, 'inOrderOf').mockImplementation((entities) => {
    const ordered = reorder(entities)
    const step = ordered.raw.step.bind(ordered.raw)
    vi.spyOn(ordered.raw, 'step').mockImplementation((...args) => {
      if (ordered.raw.timestep > 0) before = live(fixture).state()
      step(...args)
    })
    return ordered
  })
  return () => defined(before)
}

async function saveWhileTurning(backend: MemorySaveBackend) {
  const playing = await saveFixture(backend, false)
  playing.game.loadSceneByName('room')
  await playing.game.assets.ready()
  playing.step(1)
  launch(playing)
  const previous = live(playing).state()
  expect(previous[0]).toBeGreaterThan(10)
  expect(previous[1]).toBeGreaterThan(10)
  expect(await playing.game.saves.save()).toBe(true)
  playing.step(1)
  return { previous, continued: live(playing).state() }
}

function expectState(actual: HingeState, expected: HingeState): void {
  expect(actual[0]).toBeCloseTo(expected[0], 4)
  expect(actual[1]).toBeCloseTo(expected[1], 4)
}

it('restores the angle, speed and pivot before integrating in the reordered world', async () => {
  const backend = new MemorySaveBackend()
  const { previous, continued } = await saveWhileTurning(backend)
  const loading = await saveFixture(backend, true)
  expect(await loading.game.saves.load()).toBe(true)
  expect(worldOf(loading.game).raw.impulseJoints.len()).toBe(0)
  loading.models.release(modelAnchor)
  await loading.game.assets.ready()
  const shuffled = worldOf(loading.game)
  expect(shuffled.shuffled).toBe(true)
  const before = atIntegration(loading)
  loading.step(1)

  const restored = live(loading)
  expect(restored.world).not.toBe(shuffled)
  expectState(before(), previous)
  expect(restored.state()[0]).toBeCloseTo(continued[0], 1)
  // The joint's solver cache isn't part of a Save, but it must retain its spin after the step too.
  expect(Math.abs(restored.state()[1] - continued[1])).toBeLessThan(continued[1] * 0.02)
  expect(gapOf(revoluteOf(loading, restored.body))).toBeLessThan(0.002)
})

it('restores at the frame after simulation steps while the collider is loading', async () => {
  const backend = new MemorySaveBackend()
  const { continued } = await saveWhileTurning(backend)
  const loading = await saveFixture(backend, true)
  expect(await loading.game.saves.load()).toBe(true)
  const leaf = live(loading)
  const closed = leaf.body.translation()
  launch(loading)
  expect(leaf.world.raw.impulseJoints.len()).toBe(0)
  expect(leaf.body.translation()).toEqual(closed)
  expect(leaf.body.rotation().y).toBe(0)

  loading.models.release(modelAnchor)
  await loading.game.assets.ready()
  loading.step(1)

  const joint = revoluteOf(loading, leaf.body)
  expect(joint.anchor1()).toMatchObject({ x: 0, y: 0, z: 0 })
  expect(gapOf(joint)).toBeLessThan(0.002)
  expect(leaf.state()[0]).toBeCloseTo(continued[0], 1)
  expect(leaf.body.rotation().y).toBeCloseTo(Math.sin(continued[0] * Math.PI / 360), 3)
})

it('saves again the angle a load left waiting while the frame is still loading', async () => {
  const backend = new MemorySaveBackend()
  const { continued } = await saveWhileTurning(backend)
  const loading = await saveFixture(backend, true)
  expect(await loading.game.saves.load()).toBe(true)
  loading.step(2)
  expect(live(loading).world.raw.impulseJoints.len()).toBe(0)
  expect(await loading.game.saves.save()).toBe(true)

  const again = await saveFixture(backend, false)
  expect(await again.game.saves.load()).toBe(true)
  await again.game.assets.ready()
  again.step(1)
  expect(live(again).state()[0]).toBeCloseTo(continued[0], 1)
})

it('restores a nameless Save onto the mounted joint and ignores invalid pairs', async () => {
  const fixture = await physicsFixture([door()], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  launch(fixture)
  const leaf = live(fixture)
  const save = fixture.game.saves.capture()
  const state = leaf.state()
  fixture.step(8)
  expect(leaf.state()[0]).toBeGreaterThan(state[0])
  expect(fixture.game.saves.apply(save)).toBe(true)
  expectState(leaf.state(), state)
  for (const invalid of [[30, 'fast'], [360, 50], [20], [0, 1e24], [0, 1e200]]) leaf.rigid.restoreState?.(invalid)
  expectState(leaf.state(), state)
})

it('restores relative to a moving target without pulling it out of position', async () => {
  const frame = box('Frame', [0, 1.15, 0], { size: [0.1, 2, 0.1] })
  const target = { ...frame, components: [...defined(frame.components), { type: 'RigidBody' }] }
  const fixture = await physicsFixture([door({ hingeTarget: 'Frame' }), target], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  const leaf = live(fixture)
  const anchor = live(fixture, 'Frame').body
  anchor.setTranslation({ x: 3, y: 1.15, z: 4 }, true)
  anchor.setRotation({ x: 0, y: 0, z: 0.5, w: Math.sqrt(0.75) }, true)
  anchor.setLinvel({ x: 0, y: 0, z: 2 }, true)
  anchor.setAngvel({ x: 0, y: 0, z: 1 }, true)
  const point = anchor.translation()
  leaf.rigid.restoreState?.([38, 45])
  const joint = revoluteOf(fixture, leaf.body)
  expectState(leaf.state(), [38, 45])
  expect(anchor.translation()).toEqual(point)
  expect(gapOf(joint)).toBeLessThan(1e-5)
  const v1 = anchor.velocityAtPoint(point)
  const v2 = leaf.body.velocityAtPoint(point)
  expect(Math.hypot(v1.x - v2.x, v1.y - v2.y, v1.z - v2.z)).toBeLessThan(1e-5)
})

const validBallState = [[0, 1.5, 0], [0, 0, 0, 1], [1, 2, 3], [0.1, 0.2, 0.3]]
const invalidBallStates: SaveValue[] = [
  [30, 20],
  [[0, 1.5, 0], [0, 0, 0, 0], ...validBallState.slice(2)],
  [[0, 1.5, 0], [0, 0, 1, 1], ...validBallState.slice(2)],
  [[1e40, 1, 0], ...validBallState.slice(1)],
  [...validBallState.slice(0, 2), [1.4e19, 1.4e19, 1], [0, 0, 0]],
  [...validBallState.slice(0, 3), [0, 0, 1e24]],
  [...validBallState.slice(0, 3), [0, 'fast', 0]],
]

async function resaveWaitingChain(fixture: Awaited<ReturnType<typeof chainSaveFixture>>): Promise<void> {
  const { game, models } = fixture
  const expected = (await game.saves.read())?.entities
  expect(expected).toHaveLength(3)
  expect(game.physics.recordOf(defined(game.find('Top')))).toBeUndefined()
  for (const value of invalidBallStates) {
    defined(game.find('Top')?.get(RigidBody)).restoreState?.(value)
    live(fixture, 'Tip').rigid.restoreState?.(value)
  }
  expect(await game.saves.save()).toBe(true)
  expect((await game.saves.read())?.entities).toEqual(expected)
  models.release(topFile)
  models.release(anchorFile)
  await game.assets.ready()
  expect(worldOf(game).shuffled).toBe(true)
}

it.each([false, true])('restores each moving ball link before integration (late bodies: %s)', async (late) => {
  const backend = new MemorySaveBackend()
  const playing = await chainSaveFixture(backend, false)
  playing.game.loadSceneByName('chain')
  await playing.game.assets.ready()
  playing.step(1)
  live(playing, 'Tip').body.applyImpulse({ x: 2, y: 0, z: -1 }, true)
  playing.step(12)
  const expected = linkStates(playing)
  expect(defined(expected[0])[0]).toBeGreaterThan(0.15)
  expect(await playing.game.saves.save()).toBe(true)

  const loading = late ? await chainSaveFixture(backend, true) : playing
  expect(await loading.game.saves.load()).toBe(true)
  if (late) await resaveWaitingChain(loading)
  const before = beforeChainStep(loading, () => linkStates(loading))
  loading.step(1)
  before().forEach((state, index) => state.forEach((value, part) => expect(value).toBeCloseTo(defined(defined(expected[index])[part]), 5)))
  for (const { name } of CHAIN) {
    const { body, entity } = live(loading, name)
    expect(gapOf(ballOf(loading, body))).toBeLessThan(0.02)
    expect(entity.stepMotion.isStill).toBe(true)
  }
})

it('ignores invalid world-space state atomically on a mounted ball', async () => {
  const fixture = await physicsFixture([door({ hingeType: 'ball' })], { simulation: ZERO_GRAVITY })
  fixture.step(1)
  const { rigid, body } = live(fixture)
  const save = fixture.game.saves.capture()
  launch(fixture)
  const swung = body.translation()
  expect(fixture.game.saves.apply(save)).toBe(true)
  expect(body.translation()).not.toEqual(swung)
  const expected = fixture.game.saves.capture().entities
  for (const value of invalidBallStates) {
    rigid.restoreState?.(value)
    expect(fixture.game.saves.capture().entities).toEqual(expected)
  }
})

class Progress extends Component {
  static override componentName = 'Progress'
  value = 7
  override saveState() { return this.value }
  override restoreState(value: unknown) { if (typeof value === 'number') this.value = value }
}

it('keeps the bytes and path selection of a Save next to a plain RigidBody', async () => {
  const wall = box('Twin', [0, 3, 0], {})
  const meter = { name: 'Twin', components: [{ type: 'Progress' }] }
  const backend = new MemorySaveBackend()
  const game = { saves: { backend } }
  const baseline = await physicsFixture([wall, meter], { components: { Progress }, game })
  const withBody = await physicsFixture([{ ...wall, components: [...defined(wall.components), { type: 'RigidBody' }] }, meter], { components: { Progress }, game })
  const twin = defined(withBody.game.find('Twin')?.get(RigidBody))
  expect(typeof twin.saveState).toBe('undefined')
  expect(typeof twin.restoreState).toBe('undefined')
  const captured = baseline.game.saves.capture()
  vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(captured.savedAt)
  expect(await baseline.game.saves.save('baseline')).toBe(true)
  expect(await withBody.game.saves.save('with-body')).toBe(true)
  expect(await backend.read('with-body')).toBe(await backend.read('baseline'))
  const progress = defined(withBody.game.entities.find((entity) => entity.has(Progress))?.get(Progress))
  progress.value = 0
  expect(await withBody.game.saves.load('baseline')).toBe(true)
  expect(progress.value).toBe(7)
})

it('selects the same first hinged entity on save and load even before its joint exists', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const backend = new MemorySaveBackend()
  const doorWithProgress = door()
  const fixture = await physicsFixture([
    door({ hingeTarget: 'Missing Frame' }),
    { ...doorWithProgress, position: [10, 1.15, 0], components: [...defined(doorWithProgress.components), { type: 'Progress' }] },
  ], { simulation: ZERO_GRAVITY, components: { Progress }, game: { saves: { backend } } })
  fixture.step(1)
  const { game } = fixture
  const mounted = defined(game.entities.find((entity) => entity.has(Progress)))
  defined(mounted.get(RigidBody)).restoreState?.([36, 15])
  const expected = [{ path: ['Door'], components: { RigidBody: [0, 0] } }]
  expect(await game.saves.save()).toBe(true)
  expect((await game.saves.read())?.entities).toEqual(expected)
  expect(warn).toHaveBeenCalledWith('[waica] saves: two entities named "Door" keep state; only the first is saved')

  expect(await game.saves.load()).toBe(true)
  expectState(defined(worldOf(game).hingeStateOf(mounted)), [36, 15])
  expect(await game.saves.save()).toBe(true)
  expect((await game.saves.read())?.entities).toEqual(expected)
})
