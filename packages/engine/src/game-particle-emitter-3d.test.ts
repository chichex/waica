// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { ParticleEmitter3D } from './components/particle-emitter-3d.js'
import {
  particleCorner,
  particleMesh,
  particleMeshes,
  particlePoints,
  type ParticleMesh,
} from './components/test-particle-emitter.js'
import { SIMULATION_STEP } from './fixed-step.js'
import type { Game } from './game.js'
import { loadScene } from './scene.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeRendering } from './test-renderer.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'
import { match } from './test-support.js'

use3dTestEnvironment()

const REGISTRY = registryOf({ ParticleEmitter3D })

async function particleGame(): Promise<Game> {
  const { game } = await ready3dGame()
  loadScene(game, scene3d([]), REGISTRY)
  return game
}

const near = (values: readonly number[]): unknown[] => values.map((value) => match.closeTo(value, 4))

function aimCamera(game: Game, position: readonly [number, number, number]): void {
  game.camera.position.set(...position)
  game.camera.lookAt(0, 0, 0)
}

/** Whether the first quad's lower edge runs along the camera's right. */
function expectFacing(game: Game, mesh: ParticleMesh): void {
  const right = new THREE.Vector3(1, 0, 0).transformDirection(game.camera.matrixWorld)
  expect(particleCorner(mesh, 0, 1).sub(particleCorner(mesh, 0, 0)).toArray()).toEqual(near(right.toArray()))
}

it('draws all the particles of an emitter with one mesh', async () => {
  const game = await particleGame()
  game.spawn('Dust').add(ParticleEmitter3D, { positionSpread: [2, 2, 2] }).emit(50)
  renderFrame(game)

  expect(particleMeshes(game)).toHaveLength(1)
  expect(particleMesh(game).geometry.drawRange).toEqual({ start: 0, count: 50 * 6 })
  game.dispose()
})

it('faces the camera a frame is drawn from, wherever an onFrame hook left it', async () => {
  const game = await particleGame()
  game.spawn('Dust').add(ParticleEmitter3D).emit(1)
  renderFrame(game)
  expectFacing(game, particleMesh(game))

  game.onFrame(() => aimCamera(game, [10, 4, -2]))
  renderFrame(game)
  expectFacing(game, particleMesh(game))
  game.dispose()
})

it('turns the particles after the shake, from the camera the frame draws', async () => {
  const game = await particleGame()
  const emitter = game.spawn('Dust').add(ParticleEmitter3D)
  const faced: number[][] = []
  const drawn: number[][] = []
  vi.spyOn(emitter, 'face').mockImplementation(({ position }) => {
    faced.push([position.x, position.y])
  })
  fakeRendering.onRender = (_scene, { position }) => {
    drawn.push([position.x, position.y])
  }
  game.cameraEffects.shake({ intensity: 1, seconds: 1 })
  stepFrame(game)

  expect(faced).toHaveLength(1)
  expect(faced).toEqual(drawn)
  expect(faced).not.toEqual([[0, 0]])
  game.dispose()
})

it('keeps world particles where they came out, and local ones on their entity', async () => {
  const game = await particleGame()
  const owner = game.spawn('Rocket')
  owner.position.set(1, 2, 3)
  owner.add(ParticleEmitter3D, { space: 'world' }).emit(1)
  owner.add(ParticleEmitter3D, { space: 'local' }).emit(1)
  owner.position.set(4, 5, 6)
  renderFrame(game)

  expect(particleMeshes(game).map(particlePoints)).toEqual([[near([1, 2, 3])], [near([4, 5, 6])]])
  game.dispose()
})

it('clears its particles with the entity by default', async () => {
  const game = await particleGame()
  const entity = game.spawn('Clear')
  const emitter = entity.add(ParticleEmitter3D)
  emitter.emit(1)
  const mesh = particleMesh(game)
  const geometry = vi.spyOn(mesh.geometry, 'dispose')

  entity.destroy()
  expect(emitter.emit(1)).toBe(0)
  expect(mesh.parent).toBeNull()
  expect(geometry).toHaveBeenCalledTimes(1)
  game.dispose()
})

it('drains without a jump, still moving and facing the camera until the last particle expires', async () => {
  const game = await particleGame()
  const entity = game.spawn('Drain')
  entity.position.set(1, 2, 3)
  entity.add(ParticleEmitter3D, {
    destroyMode: 'drain', space: 'local', velocity: [0, 0, 60], lifetime: SIMULATION_STEP * 2,
  }).emit(1)
  const mesh = particleMesh(game)
  renderFrame(game)
  expect(particlePoints(mesh)).toEqual([near([1, 2, 3])])

  entity.destroy()
  renderFrame(game)
  expect(particlePoints(mesh)).toEqual([near([1, 2, 3])])

  aimCamera(game, [-6, 3, 4])
  stepFrame(game)
  expect(particlePoints(mesh)).toEqual([near([1, 2, 4])])
  expectFacing(game, mesh)

  stepFrame(game)
  expect(mesh.parent).toBeNull()
  game.dispose()
})

it.each([
  ['unloadScene()', (game: Game): void => game.unloadScene()],
  ['a scene that replaces it', (game: Game): void => loadScene(game, scene3d([]), REGISTRY)],
  ['dispose()', (game: Game): void => game.dispose()],
])('frees a drain with %s', async (_name, end) => {
  const game = await particleGame()
  const entity = game.spawn('Drain')
  entity.add(ParticleEmitter3D, { destroyMode: 'drain', lifetime: 10 }).emit(1)
  const mesh = particleMesh(game)
  const geometry = vi.spyOn(mesh.geometry, 'dispose')
  entity.destroy()
  expect(mesh.parent).toBe(game.scene)

  end(game)
  expect(mesh.parent).toBeNull()
  expect(geometry).toHaveBeenCalledTimes(1)
  game.dispose()
})
