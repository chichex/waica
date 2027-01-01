// Test support for the scenes compiled before they show (ADR 0089), excluded from builds. The test files mock three's
// WebGPURenderer with test-renderer.ts.
import * as THREE from 'three/webgpu'
import { expect, vi } from 'vitest'
import { flush } from './assets/test-helpers.js'
import { PointLight } from './components/point-light.js'
import { Sun } from './components/sun.js'
import type { Game } from './game.js'
import type { GameOptions } from './game-options.js'
import type { SceneJson, SceneRegistry, SceneRenderJson } from './scene.js'
import { ready3dGame, registryOf, scene3d, type Game3d } from './test-game-3d.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { renderFrame } from './test-sprite-batches.js'

export const REGISTRY = registryOf({ Sun, PointLight })
const SUN = { name: 'Sun', components: [{ type: 'Sun' }] }
const LAMP = { name: 'Lamp', position: [0, 2, 2] as [number, number, number], components: [{ type: 'PointLight' }] }

/** A scene with a Sun, which casts a shadow. */
export const yardScene = (render: SceneRenderJson = {}): SceneJson => scene3d([SUN], render)
/** A scene with a lamp. */
export const CAVE = scene3d([LAMP])
export const FLAT: SceneJson = { waicaScene: 3, entities: [] }
export const SCENES = { yard: yardScene(), cave: CAVE, flat: FLAT }

/** A Game with `scenes` registered and none loaded. */
export async function gameWith(
  scenes: Record<string, SceneJson> = SCENES,
  registry: SceneRegistry = REGISTRY,
  extra: Partial<GameOptions> = {},
): Promise<Game3d> {
  const built = await ready3dGame(undefined, undefined, extra)
  built.game.registerSceneCatalog({ scenes, registry })
  return built
}

/** A Game that already drew the cave, so nothing but the next compiled scene is in the compile queue. */
export async function gameInCave(
  scenes: Record<string, SceneJson> = SCENES,
  registry: SceneRegistry = REGISTRY,
  extra: Partial<GameOptions> = {},
): Promise<Game3d> {
  const built = await gameWith(scenes, registry, extra)
  built.game.loadSceneByName('cave')
  renderFrame(built.game)
  await flush()
  fakeRendering.compiles.length = 0
  fakeRendering.draws.length = 0
  return built
}

/** Holds every compile that has not settled yet; call what it returns to let them all end. */
export function holdCompiles(): () => void {
  let open = (): void => {}
  fakeRendering.compileGate = new Promise<void>((resolve) => {
    open = resolve
  })
  return open
}

/** The compiles of the Game's own scene. */
export function sceneCompiles(game: Game): number {
  return fakeRendering.compiles.filter(({ object }) => object === game.scene).length
}

/** Waits until the scene's first compile was asked for: the recorded frame is behind. */
export async function compiling(game: Game): Promise<void> {
  await vi.waitFor(() => expect(sceneCompiles(game)).toBeGreaterThan(0))
}

export function canvasDraws(): number {
  return fakeRendering.draws.filter(({ target }) => target === null).length
}

/** Makes the compile of the Game's scene fail; the others go on as they did. */
export function failSceneCompile(game: Game): void {
  const renderer = lastFakeRenderer()
  const compile = renderer.compileAsync.bind(renderer)
  vi.spyOn(renderer, 'compileAsync').mockImplementation((object, camera, scene) =>
    object === game.scene ? Promise.reject(new Error('shader lost')) : compile(object, camera, scene))
}

/** A mesh with a material of its own, named. */
export function namedMesh(name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  mesh.name = name
  return mesh
}
