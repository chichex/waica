// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { Component } from './component.js'
import { ParticleEmitter3D } from './components/particle-emitter-3d.js'
import {
  particleCorner,
  particleMesh,
  particleMeshes,
  particlePoints,
  type ParticleMesh,
} from './components/test-particle-emitter.js'
import type { Entity } from './entity.js'
import { SIMULATION_STEP } from './fixed-step.js'
import { frameMs } from './fixed-step-test-support.js'
import type { Game } from './game.js'
import { loadScene } from './scene.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeRendering } from './test-renderer.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'
import { defined, match } from './test-support.js'

use3dTestEnvironment()

const REGISTRY = registryOf({ ParticleEmitter3D })

async function particleGame(interpolate = false): Promise<Game> {
  const { game } = await ready3dGame(undefined, undefined, { interpolate })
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

/** Runs `count` frames of a 144 Hz display from its frame `first` on, calling `each` after every one. */
function runDisplay(game: Game, [first, count]: readonly [first: number, count: number], each: () => void = () => {}): void {
  for (let frame = first; frame < first + count; frame += 1) {
    ;(game as unknown as { tick(time: number): void }).tick(frame * frameMs(144))
    each()
  }
}

it('draws particles between their last two steps, the local ones around their drawn entity (issue #464)', async () => {
  const game = await particleGame(true)
  const owner = game.spawn('Rocket')
  const props = { velocity: [6, 3, -9] as [number, number, number], lifetime: 10 }
  owner.add(ParticleEmitter3D, { ...props, space: 'local' }).emit(1)
  game.spawn('Dust').add(ParticleEmitter3D, { ...props, space: 'world' }).emit(1)
  let steps = 0
  game.onUpdate(() => {
    steps += 1
    owner.position.z += 0.25
  })
  runDisplay(game, [0, 10])

  runDisplay(game, [10, 24], () => {
    // The steps the frame shows: up to the one before the last, and its part of the last one.
    const shown = steps - 1 + game.stepFraction
    const [x, y, z] = [6, 3, -9].map((speed) => speed * SIMULATION_STEP * shown)
    const [local, world] = particleMeshes(game).map(particlePoints)
    expect(local).toEqual([near([defined(x), defined(y), defined(z) + 0.25 * shown])])
    expect(world).toEqual([near([defined(x), defined(y), defined(z)])])
  })
  game.dispose()
})

it('draws a particle where it came out until it has moved (issue #464)', async () => {
  const game = await particleGame(true)
  const emitter = game.spawn('Puff').add(ParticleEmitter3D, { velocity: [0, 0, 60], lifetime: 10 })
  let isEmitting = false
  game.onUpdate(() => {
    if (isEmitting) emitter.emit(1)
    isEmitting = false
  })
  // Frame 20 runs a step at 144 Hz, and frame 21 none.
  runDisplay(game, [0, 20])
  isEmitting = true
  runDisplay(game, [20, 2], () => {
    expect(game.stepFraction).toBeLessThan(0.9)
    expect(particlePoints(particleMesh(game))).toEqual([near([0, 0, 0])])
  })
  game.dispose()
})

/** Destroys its target in its next update. */
class Reaper extends Component {
  static override componentName = 'Reaper'
  target: Entity | null = null
  override onUpdate(): void {
    this.target?.destroy()
    this.target = null
  }
}

it.each([
  { when: 'between two steps', first: 6 / 144 },
  // It stands still for the step it was detached in, as without the option, and then goes on.
  { when: 'in a step, before its emitter ran', first: 0 },
])('draws a drained particle going on evenly, never back, when its entity dies $when (issue #464)', async ({ when, first }) => {
  const game = await particleGame(true)
  const reaper = game.spawn('Reaper').add(Reaper)
  const owner = game.spawn('Rocket')
  owner.add(ParticleEmitter3D, { velocity: [0, 0, 6], lifetime: 10, destroyMode: 'drain' }).emit(1)
  const drawn: number[] = []
  runDisplay(game, [0, 20])
  if (when === 'between two steps') owner.destroy()
  else reaper.target = owner
  runDisplay(game, [20, 12], () => {
    drawn.push(defined(particlePoints(particleMesh(game))[0]?.[2]))
  })

  expect(owner.alive).toBe(false)
  const moves = drawn.slice(1).map((z, index) => z - defined(drawn[index]))
  expect(Math.min(...moves)).toBeCloseTo(first, 4)
  expect(moves.at(-1)).toBeCloseTo(6 / 144, 4)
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
