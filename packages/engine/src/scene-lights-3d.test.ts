// @vitest-environment happy-dom
// What keeps the text of the lit shaders the same from the first 3D scene on (issue #488, ADR 0080): the Ambient Light and
// the camera's uniforms are older than the lights of every scene. What the light shows: components/lights-3d.test.ts.
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { flush } from './assets/test-helpers.js'
import { PointLight } from './components/point-light.js'
import { Sun } from './components/sun.js'
import type { Game } from './game.js'
import { loadScene } from './scene.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { renderFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

const REGISTRY = registryOf({ Sun, PointLight })
const LEVEL = scene3d([
  { name: 'Sun', components: [{ type: 'Sun' }] },
  { name: 'Lamp', components: [{ type: 'PointLight' }] },
])

/** Loads the level and draws a frame of it. */
function enter(game: Game): void {
  loadScene(game, LEVEL, REGISTRY)
  renderFrame(game)
}

function lightsUnder(root: THREE.Object3D): THREE.Light[] {
  const found: THREE.Light[] = []
  root.traverse((object) => {
    if (object instanceof THREE.Light) found.push(object)
  })
  return found
}

/** What each compile was given, as it was at the call: three reads it before it returns. */
interface Prepared {
  readonly inScene: readonly THREE.Object3D[]
  readonly camera: unknown
  readonly drawsBefore: number
}

function watchCompiles(): Prepared[] {
  const renderer = lastFakeRenderer()
  const compile = renderer.compileAsync.bind(renderer)
  const prepared: Prepared[] = []
  vi.spyOn(renderer, 'compileAsync').mockImplementation((object, camera, scene) => {
    prepared.push({ inScene: object instanceof THREE.Scene ? [...object.children] : [], camera, drawsBefore: fakeRendering.draws.length })
    return compile(object, camera, scene)
  })
  return prepared
}

/** The triangle of a compile. */
function triangleOf({ inScene }: Prepared): THREE.Mesh<THREE.BufferGeometry, THREE.Material> {
  const triangle = inScene.find((object): object is THREE.Mesh<THREE.BufferGeometry, THREE.Material> => object instanceof THREE.Mesh)
  return defined(triangle, 'the triangle')
}

it('has an Ambient Light older than the lights of the scene, the first one included', async () => {
  const { game } = await ready3dGame()
  enter(game)

  const [oldest, ...others] = lightsUnder(game.scene).sort((one, other) => one.id - other.id)
  expect(oldest).toBeInstanceOf(THREE.AmbientLight)
  expect(others).toHaveLength(2)
  game.dispose()
})

it('compiles a triangle under that light alone before the first 3D frame, once in the life of the Game', async () => {
  const { game } = await ready3dGame()
  const prepared = watchCompiles()
  enter(game)
  const ambient = lightsUnder(game.scene).find((light) => light instanceof THREE.AmbientLight)

  const [first] = prepared
  const triangle = triangleOf(defined(first))
  expect(first).toEqual({ inScene: [ambient, triangle], camera: game.camera, drawsBefore: 0 })
  expect(triangle.frustumCulled).toBe(false)
  // It is never drawn, and the light is back in the scene for the frame.
  expect(fakeRendering.draws.map(({ scene }) => scene)).toEqual([game.scene])
  expect(ambient?.parent).toBe(game.scene)

  renderFrame(game)
  enter(game)
  game.unloadScene()
  enter(game)
  expect(prepared).toHaveLength(1)
  game.dispose()
})

it('compiles nothing for a 2D scene, and the triangle once a 3D one comes after it', async () => {
  const { game } = await ready3dGame()
  const prepared = watchCompiles()
  loadScene(game, { waicaScene: 3, entities: [] }, REGISTRY)
  renderFrame(game)
  expect(prepared).toEqual([])

  enter(game)
  expect(prepared).toHaveLength(1)
  game.dispose()
})

it.each([
  { how: 'compiles', failure: null },
  { how: 'fails, which it logs', failure: new Error('shader lost') },
])('frees the triangle as soon as it $how', async ({ failure }) => {
  const { game } = await ready3dGame()
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  let settle = (): void => {}
  fakeRendering.compileGate = new Promise<void>((resolve, reject) => {
    settle = () => (failure ? reject(failure) : resolve())
  })
  const prepared = watchCompiles()
  enter(game)
  const { geometry, material } = triangleOf(defined(prepared[0]))
  const disposals = [vi.spyOn(geometry, 'dispose'), vi.spyOn(material, 'dispose')]
  await flush()
  for (const dispose of disposals) expect(dispose).not.toHaveBeenCalled()

  settle()
  await flush()

  for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1)
  expect(logged.mock.calls).toEqual(failure ? [['[waica] first 3D shader failed: shader lost']] : [])
  game.dispose()
})

it('leaves the triangle out while an image is being prepared, and an image prepared after it waits for it', async () => {
  // The fake renderer refuses a compile that starts before the last one settled, as three breaks.
  const { game } = await ready3dGame()
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const prepared = watchCompiles()
  let open = (): void => {}
  fakeRendering.compileGate = new Promise<void>((resolve) => {
    open = resolve
  })
  const image = game.assets.prepare(['/sheet.png'], { pixelArt: true })
  await vi.waitFor(() => expect(prepared).toHaveLength(1))
  enter(game)
  open()
  await image
  expect(prepared.filter(({ inScene }) => inScene.length > 0)).toEqual([])
  game.dispose()

  const { game: other } = await ready3dGame()
  const later = watchCompiles()
  enter(other)
  await other.assets.prepare(['/sheet.png'], { pixelArt: true })
  expect(later.map(({ inScene }) => inScene.length)).toEqual([2, 0, 0])
  expect(logged).not.toHaveBeenCalled()
  other.dispose()
})
