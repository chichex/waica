// @vitest-environment happy-dom
import { LinearFilter } from 'three'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { flush } from '../assets/test-helpers.js'
import { authoringDefaults } from '../authoring-defaults.js'
import { SIMULATION_STEP } from '../fixed-step.js'
import type { Game } from '../game.js'
import type { Vec3Json } from '../scene-camera-3d.js'
import { loadScene, type SceneEntityJson } from '../scene.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment, type Game3d } from '../test-game-3d.js'
import { renderFrame, stepFrame } from '../test-sprite-batches.js'
import { defined, match } from '../test-support.js'
import { ParticleEmitter3D } from './particle-emitter-3d.js'
import { makeParticleGame, particleMesh, particleMeshes, particlePoints } from './test-particle-emitter.js'

use3dTestEnvironment()

async function particleGame(entities: SceneEntityJson[] = []): Promise<Game3d> {
  const made = await ready3dGame()
  loadScene(made.game, scene3d(entities), registryOf({ ParticleEmitter3D }))
  return made
}

/** Where a new frame draws each emitter's particles. */
function drawnPoints(game: Game): number[][][] {
  renderFrame(game)
  return particleMeshes(game).map(particlePoints)
}

/** The color and alpha a new frame writes for each particle of the first emitter. */
function drawnColors(game: Game): number[][] {
  renderFrame(game)
  const { geometry } = particleMesh(game)
  const colors = geometry.getAttribute('color')
  return Array.from({ length: geometry.drawRange.count / 6 }, (_, slot) => {
    const vertex = slot * 4
    return [colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex), colors.getW(vertex)]
  })
}

const near = (values: readonly number[]): unknown[] => values.map((value) => match.closeTo(value, 4))

it('has the defaults of the 2D emitter with a third axis, and none of what only 2D draws', () => {
  expect(ParticleEmitter3D.componentName).toBe('ParticleEmitter3D')
  expect(ParticleEmitter3D.displayName).toBe('Particle Emitter (3D)')
  expect(ParticleEmitter3D.space).toBe('3d')
  const defaults = {
    rate: 0, emitting: true, lifetime: 1,
    positionSpread: [0, 0, 0], velocity: [0, 0, 0], velocitySpread: [0, 0, 0], gravity: [0, 0, 0],
    space: 'world', seed: 1, capacity: 256, overflow: 'recycle-oldest', destroyMode: 'clear',
    width: 1, height: 1, startScale: 1, endScale: 1,
    startColor: 0xffffff, endColor: 0xffffff, startAlpha: 1, endAlpha: 0,
    texture: '', intensity: 1, blend: 'normal',
  }
  expect(authoringDefaults(ParticleEmitter3D)).toEqual(defaults)
  expect(Object.keys(ParticleEmitter3D.params)).toEqual(Object.keys(defaults))
  expect(ParticleEmitter3D.params).toMatchObject({
    positionSpread: { kind: 'vector3' },
    velocity: { kind: 'vector3' },
    velocitySpread: { kind: 'vector3' },
    gravity: { kind: 'vector3' },
    texture: { kind: 'texture' },
    intensity: { min: 0, max: 100 },
  })
})

it('gives the same particles for the same seed, and others for another', async () => {
  const { game } = await particleGame()
  const spreads = { positionSpread: [1, 2, 3] as Vec3Json, velocitySpread: [3, 2, 1] as Vec3Json }
  for (const seed of [5, 5, 6]) game.spawn('Dust').add(ParticleEmitter3D, { ...spreads, seed }).emit(20)
  for (let step = 0; step < 10; step += 1) stepFrame(game)

  const [first, replay, other] = drawnPoints(game)
  expect(first).toHaveLength(20)
  expect(replay).toEqual(first)
  expect(other).not.toEqual(first)
  game.dispose()
})

it('spreads positions and velocities on the three axes, each within its own range', async () => {
  const { game } = await particleGame()
  const range: Vec3Json = [1, 2, 3]
  game.spawn('Smoke').add(ParticleEmitter3D, { positionSpread: range }).emit(200)
  const sparks = game.spawn('Sparks').add(ParticleEmitter3D, { velocitySpread: range, lifetime: 10 })
  sparks.emit(200)
  sparks.onUpdate(1)

  for (const points of drawnPoints(game)) {
    for (const [axis, limit] of range.entries()) {
      const values = points.map((point) => defined(point[axis]))
      expect(Math.max(...values)).toBeLessThanOrEqual(limit + 1e-4)
      expect(Math.max(...values)).toBeGreaterThan(limit * 0.8)
      expect(Math.min(...values)).toBeGreaterThanOrEqual(-limit - 1e-4)
      expect(Math.min(...values)).toBeLessThan(-limit * 0.8)
    }
  }
  game.dispose()
})

it('emits at its rate until emitting is off, and a burst either way', async () => {
  const { game } = await particleGame()
  const emitter = game.spawn('Smoke').add(ParticleEmitter3D, { rate: 30 })
  for (let step = 0; step < 4; step += 1) stepFrame(game)
  expect(emitter.active).toBe(2)

  emitter.emitting = false
  for (let step = 0; step < 4; step += 1) stepFrame(game)
  expect(emitter.active).toBe(2)
  expect(emitter.emit(3)).toBe(3)
  expect(emitter.inspectState()).toEqual({ active: 5, capacity: 256, emitting: false })
  game.dispose()
})

it('replaces its oldest particles at capacity, or rejects the new ones', async () => {
  const { game } = await particleGame()
  const recycling = game.spawn('Recycling').add(ParticleEmitter3D, { capacity: 3 })
  const dropping = game.spawn('Dropping').add(ParticleEmitter3D, { capacity: 3, overflow: 'drop-new' })
  for (const emitter of [recycling, dropping]) {
    emitter.emit(2)
    emitter.entity.position.set(0, 0, 7)
  }
  expect(recycling.emit(2)).toBe(2)
  expect(dropping.emit(2)).toBe(1)

  const depths = drawnPoints(game).map((points) => points.map((point) => point[2]).sort())
  expect(depths).toEqual([[0, 7, 7], [0, 0, 7]])
  game.dispose()
})

it('removes a particle at the end of its life', async () => {
  const { game } = await particleGame()
  const emitter = game.spawn('Spark').add(ParticleEmitter3D, { lifetime: SIMULATION_STEP * 2 })
  emitter.emit(1)
  stepFrame(game)
  expect(emitter.active).toBe(1)
  stepFrame(game)
  expect(emitter.active).toBe(0)
  expect(particleMesh(game).visible).toBe(false)
  game.dispose()
})

it('moves by a velocity and a gravity of three axes, along the world whatever way its entity is turned or scaled', async () => {
  const { game } = await particleGame()
  const entity = game.spawn('Fountain')
  entity.node.rotation.set(0.3, Math.PI / 2, 0)
  entity.scale.set(2, 3, 4)
  const emitter = entity.add(ParticleEmitter3D, { velocity: [1, 2, 3], gravity: [0, -2, 4], lifetime: 10 })
  emitter.emit(1)

  emitter.onUpdate(1)
  expect(drawnPoints(game)).toEqual([[near([1, 0, 7])]])
  emitter.onUpdate(1)
  expect(drawnPoints(game)).toEqual([[near([2, -2, 18])]])
  game.dispose()
})

it('emits from where a child entity stands in the world', async () => {
  const { game } = await particleGame([
    { name: 'Hero', position: [3, 1, -2] },
    { name: 'Torch', parent: 'Hero', position: [0, 2, 0], components: [{ type: 'ParticleEmitter3D' }] },
  ])
  const emitter = defined(defined(game.find('Torch')).get(ParticleEmitter3D))
  emitter.emit(1)
  defined(game.find('Hero')).position.set(8, 1, -2)
  stepFrame(game)
  emitter.emit(1)

  expect(drawnPoints(game)).toEqual([[near([3, 3, -2]), near([8, 3, -2])]])
  game.dispose()
})

it('draws its texture smoothed, and flat quads when the image fails', async () => {
  const { game, textures } = await particleGame()
  textures.failUrl('/broken.png')
  const emitter = game.spawn('Smoke').add(ParticleEmitter3D, { texture: '/smoke.png' })
  emitter.emit(1)
  const { material } = particleMesh(game)
  expect(defined(material.map).magFilter).toBe(LinearFilter)

  emitter.texture = '/broken.png'
  expect(material.map).not.toBeNull()
  await flush()
  expect(material.map).toBeNull()
  renderFrame(game)
  expect(particleMesh(game).visible).toBe(true)
  game.dispose()
})

it.each(['normal', 'additive'] as const)('multiplies the color of the particles emitted from then on by its intensity, not their alpha, with blend %s (issue #453)', async (blend) => {
  const { game } = await particleGame()
  const tint = { startColor: 0x336699, endColor: 0x336699, startAlpha: 0.5, endAlpha: 0.5 }
  const emitter = game.spawn('Spark').add(ParticleEmitter3D, { ...tint, blend })
  emitter.emit(1)
  emitter.intensity = 3
  emitter.emit(1)

  expect(drawnColors(game)).toEqual([near([0.2, 0.4, 0.6, 0.5]), near([0.6, 1.2, 1.8, 0.5])])
  game.dispose()
})

it('keeps the intensity each particle came out with when another one dies (issue #453)', async () => {
  const { game } = await particleGame()
  const emitter = game.spawn('Spark').add(ParticleEmitter3D, { lifetime: SIMULATION_STEP })
  emitter.emit(1)
  emitter.lifetime = 10
  for (const intensity of [2, 3]) {
    emitter.intensity = intensity
    emitter.emit(1)
  }
  stepFrame(game)

  expect(drawnColors(game).map(([red]) => red)).toEqual([3, 2])
  game.dispose()
})

it('keeps its intensity from 0 to 100, and takes one that is not finite as 1 (issue #453)', async () => {
  const { game } = await particleGame()
  const emitter = game.spawn('Spark').add(ParticleEmitter3D)
  for (const intensity of [-1, 500, Number.NaN, Number.POSITIVE_INFINITY]) {
    emitter.intensity = intensity
    emitter.emit(1)
  }

  expect(drawnColors(game).map(([red]) => red)).toEqual([0, 100, 1, 1])
  game.dispose()
})

it('steps its own particles alone in a preview, while the Game does not simulate (issue #453)', async () => {
  const { game } = await particleGame()
  game.simulate = false
  const emitter = game.spawn('Fire').add(ParticleEmitter3D, { rate: 60, velocity: [0, 6, 0], lifetime: 10 })
  const other = game.spawn('Smoke').add(ParticleEmitter3D, { rate: 60 })
  emitter.previewStep(SIMULATION_STEP)
  emitter.previewStep(SIMULATION_STEP)

  expect(drawnPoints(game)).toEqual([[near([0, 0.1, 0]), near([0, 0, 0])], []])
  expect(other.active).toBe(0)
  game.dispose()
})

it.each<[string, (emitter: ParticleEmitter3D) => void]>([
  ['a preview step with emitting off', (emitter) => {
    emitter.emitting = false
    emitter.previewStep(SIMULATION_STEP)
  }],
  ['previewReset', (emitter) => emitter.previewReset()],
])('leaves no particle of the preview after %s (issue #453)', async (_, end) => {
  const { game } = await particleGame()
  game.simulate = false
  const emitter = game.spawn('Fire').add(ParticleEmitter3D, { rate: 60 })
  emitter.previewStep(SIMULATION_STEP)
  renderFrame(game)
  expect(particleMesh(game).visible).toBe(true)

  end(emitter)
  renderFrame(game)
  expect(emitter.active).toBe(0)
  expect(particleMesh(game).visible).toBe(false)
  game.dispose()
})

it('ignores previewStep and previewReset while the Game simulates (issue #453)', async () => {
  const { game } = await particleGame()
  const emitter = game.spawn('Fire').add(ParticleEmitter3D, { rate: 60, velocity: [0, 6, 0] })
  emitter.emit(2)
  emitter.previewStep(SIMULATION_STEP)
  emitter.previewReset()

  expect(drawnPoints(game)).toEqual([[near([0, 0, 0]), near([0, 0, 0])]])
  game.dispose()
})

it('creates nothing in a 2D scene', () => {
  const game = makeParticleGame()
  const emitter = game.spawn('Smoke').add(ParticleEmitter3D, { rate: 60 })
  expect(emitter.emit(5)).toBe(0)
  emitter.onUpdate(1)
  expect(emitter.active).toBe(0)
  expect(particleMeshes(game)).toEqual([])
  game.dispose()
})
