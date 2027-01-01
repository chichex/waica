// @vitest-environment happy-dom
// A reflection in a scene compiled before it is shown (issue #553, ADR 0089, ADR 0091).
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { Model } from './components/model.js'
import { PointLight } from './components/point-light.js'
import { Sun } from './components/sun.js'
import type { Game } from './game.js'
import { createReflection3d } from './reflection-3d.js'
import type { SceneEntityJson, SceneRenderJson } from './scene.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { boxAt, drawnNames, puddle, reflectionsIn, watchRenders, type Render } from './test-reflection-3d.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { renderFrame } from './test-sprite-batches.js'
import { drawShadowMap } from './test-still-shadows.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

/** Gives its entity the reflection of the Wall as it is added, which is while its scene loads. */
class Mirroring extends Component {
  static override componentName = 'Mirroring'
  override onReady(): void {
    createReflection3d(this.game, this.entity, this.game.entities.filter(({ name }) => name === 'Wall'))
  }
}

const REGISTRY = registryOf({ Model, Sun, PointLight, Mirroring })

const mirroring = (name: string, x = 0): SceneEntityJson => {
  const surface = puddle(name)
  return { ...surface, position: [x, -1, 0], components: [...(surface.components ?? []), { type: 'Mirroring' }] }
}

const LIGHTS: SceneEntityJson[] = [
  { name: 'Sun', components: [{ type: 'Sun' }] },
  { name: 'Lamp', position: [0, 3, 3], components: [{ type: 'PointLight', props: { intensity: 10, distance: 20 } }] },
]

interface Compiled {
  readonly game: Game
  /** Every render since the scene was asked for. */
  readonly renders: Render[]
  /** For each render, whether the one before it was in the same browser task. */
  readonly sameTask: Map<Render, boolean>
  readonly shown: Promise<boolean>
}

/** The maps that a render of the scene reads, drawn in the middle of it as three would. */
function drawMaps(game: Game, camera: unknown): void {
  const nodes = new Set<THREE.ShadowNode>()
  game.scene.traverse((object) => {
    const { shadow } = object as THREE.Object3D & { shadow?: THREE.LightShadow }
    if (!object.castShadow) return
    shadow?.shadowNode?.traverse((node) => {
      if (node instanceof THREE.ShadowNode) nodes.add(node)
    })
  })
  game.scene.updateMatrixWorld()
  for (const node of nodes) drawShadowMap(node, { renderer: lastFakeRenderer(), scene: game.scene, camera: camera as THREE.Camera })
}

/** Leaves a cave for a yard with these surfaces, compiled before it is shown. */
async function compileYard(surfaces: SceneEntityJson[], render: SceneRenderJson = {}): Promise<Compiled> {
  const yard = scene3d([...LIGHTS, boxAt('Wall', 0), boxAt('Stone', 1.5), ...surfaces], render, { kind: 'perspective', position: [0, 5, 10], target: [0, 0, 0], fov: 60 })
  const { game } = await ready3dGame()
  game.registerSceneCatalog({ scenes: { yard, cave: scene3d([]) }, registry: REGISTRY })
  game.loadSceneByName('cave')
  renderFrame(game)
  fakeRendering.compiles.length = 0
  const sameTask = new Map<Render, boolean>()
  let isSameTask = false
  const renders = watchRenders(lastFakeRenderer())
  const watched = fakeRendering.onRender
  fakeRendering.onRender = (scene, camera) => {
    const isReflection = (lastFakeRenderer().renderTarget as THREE.RenderTarget | null)?.stencilBuffer === true
    // Before the maps that this render draws, which run in its task.
    const wasSameTask = isSameTask
    if (scene === game.scene && (isReflection || camera === (game.camera as unknown))) drawMaps(game, camera)
    watched?.(scene, camera)
    sameTask.set(defined(renders.at(-1)), wasSameTask)
    isSameTask = true
    setTimeout(() => {
      isSameTask = false
    }, 0)
  }
  return { game, renders, sameTask, shown: game.loadSceneCompiled('yard') }
}

it('draws each reflection for real, filtered, in a task of its own and before the occlusion, off the canvas', async () => {
  const place = await compileYard([mirroring('Puddle', -2), mirroring('Mirror', 2)], { post: { ambientOcclusion: {} } })

  await expect(place.shown).resolves.toBe(true)

  const reflections = reflectionsIn(place.renders)
  expect(reflections.map((render) => drawnNames(place.game, render))).toEqual([['Wall'], ['Wall']])
  expect(reflections.map((render) => place.sameTask.get(render))).toEqual([false, false])
  const occlusion = place.renders.findIndex((render) => render.scene === place.game.scene && render.camera === place.game.camera)
  expect(place.renders.indexOf(defined(reflections[1]))).toBeLessThan(occlusion)
  expect(place.renders.filter(({ target }) => target === null)).toEqual([])
  place.game.dispose()
})

it('records no render of the mirrored camera to compile', async () => {
  const place = await compileYard([mirroring('Puddle')])

  await place.shown

  const ofTheScene = fakeRendering.compiles.filter(({ object }) => object === place.game.scene)
  expect(ofTheScene.length).toBeGreaterThan(0)
  for (const { camera, target } of ofTheScene) {
    expect(camera).toBe(place.game.camera)
    expect((target as THREE.RenderTarget | null)?.stencilBuffer ?? false).toBe(false)
  }
  place.game.dispose()
})

it('draws the reflection, filtered, and every shadow map whole in the first frame it shows', async () => {
  const place = await compileYard([mirroring('Puddle')])
  await place.shown
  place.renders.length = 0

  renderFrame(place.game)

  const [reflection, ...others] = reflectionsIn(place.renders)
  expect(others).toEqual([])
  expect(drawnNames(place.game, defined(reflection))).toEqual(['Wall'])
  const maps = new Map<unknown, Set<string>>()
  for (const render of place.renders.filter(({ target }) => target?.depthTexture)) {
    const names = maps.get(render.target) ?? new Set<string>()
    maps.set(render.target, names)
    for (const name of drawnNames(place.game, render)) names.add(name)
  }
  // The Sun's map and the Lamp's, each with what the reflection left out too.
  expect([...maps.values()].map((names) => [...names].sort())).toEqual([['Puddle', 'Stone', 'Wall'], ['Puddle', 'Stone', 'Wall']])
  place.game.dispose()
})

it('leaves for its first view a reflection whose surface is out of view while the scene compiles', async () => {
  const place = await compileYard([mirroring('Puddle', 500)])

  await expect(place.shown).resolves.toBe(true)

  expect(reflectionsIn(place.renders)).toEqual([])
  place.game.dispose()
})
