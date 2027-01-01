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
import { createReflection3d, type Reflection3d } from './reflection-3d.js'
import type { SceneEntityJson, SceneRenderJson } from './scene.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { boxAt, drawnNames, MIRROR_CAMERA, nameOf, puddle, reflectionsIn, watchRenders, type Render } from './test-reflection-3d.js'
import { meshesUnder, ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { compiling, holdCompiles } from './test-scene-compile.js'
import { renderFrame } from './test-sprite-batches.js'
import { drawShadowMap } from './test-still-shadows.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

/** Gives its entity the reflection of the Wall as it is added, which is while its scene loads. */
class Mirroring extends Component {
  static override componentName = 'Mirroring'
  reflection: Reflection3d | null = null
  override onReady(): void {
    this.reflection = createReflection3d(this.game, this.entity, this.game.entities.filter(({ name }) => name === 'Wall'))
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
  /** The browser task of each render and each compile asked for through `here`, numbered. */
  readonly tasks: Map<Render, number>
  readonly here: () => number
  readonly shown: Promise<boolean>
}

const isMirrorTarget = (target: unknown): boolean => (target as THREE.RenderTarget | null)?.stencilBuffer === true

/** The maps that three would draw in the middle of a render of the scene: those that ask for it. */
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
  for (const node of nodes) {
    const { autoUpdate, needsUpdate } = (node as unknown as { shadow: THREE.LightShadow }).shadow
    if (autoUpdate || needsUpdate) drawShadowMap(node, { renderer: lastFakeRenderer(), scene: game.scene, camera: camera as THREE.Camera })
  }
}

/** Numbers the browser tasks in which it is asked. */
function taskCounter(): () => number {
  let task = 0
  let isOpen = false
  return () => {
    if (!isOpen) {
      isOpen = true
      task += 1
      setTimeout(() => {
        isOpen = false
      }, 0)
    }
    return task
  }
}

/** Leaves a cave for a yard with these surfaces, compiled before it is shown. */
async function compileYard(surfaces: SceneEntityJson[], render: SceneRenderJson = {}): Promise<Compiled> {
  const yard = scene3d([...LIGHTS, boxAt('Wall', 0), boxAt('Stone', 1.5), ...surfaces], render, MIRROR_CAMERA)
  const { game } = await ready3dGame()
  game.registerSceneCatalog({ scenes: { yard, cave: scene3d([]) }, registry: REGISTRY })
  game.loadSceneByName('cave')
  renderFrame(game)
  fakeRendering.compiles.length = 0
  const here = taskCounter()
  const tasks = new Map<Render, number>()
  const renders = watchRenders(lastFakeRenderer())
  const watched = fakeRendering.onRender
  fakeRendering.onRender = (scene, camera) => {
    const task = here()
    // Before the maps that this render draws, which run in its task.
    if (scene === game.scene && (isMirrorTarget(lastFakeRenderer().renderTarget) || camera === (game.camera as unknown))) drawMaps(game, camera)
    watched?.(scene, camera)
    tasks.set(defined(renders.at(-1)), task)
  }
  return { game, renders, tasks, here, shown: game.loadSceneCompiled('yard') }
}

const reflectionOf = (game: Game, name: string): Reflection3d =>
  defined(defined(game.find(name)?.get(Mirroring), name).reflection, `the reflection of ${name}`)

/** The renders that draw a shadow map: those of the scene from a light. */
const mapsIn = ({ game, renders }: Compiled): Render[] =>
  renders.filter((render) => render.scene === game.scene && render.camera !== (game.camera as unknown) && !isMirrorTarget(render.target))

/** One compile of the scene as the mirrored camera sees it. */
interface MirrorCompile {
  readonly task: number
  readonly drawn: string[]
  readonly lights: number
  /** What `node` read, and the texture of the target compiled for. */
  readonly read: unknown
  readonly into: unknown
}

/** Notes each compile for a mirrored camera; `settle` may make it end another way. */
function watchMirrorCompiles(place: Compiled, settle?: () => Promise<void>): MirrorCompile[] {
  const { game, here } = place
  const renderer = lastFakeRenderer()
  const compile = renderer.compileAsync.bind(renderer)
  const compiles: MirrorCompile[] = []
  vi.spyOn(renderer, 'compileAsync').mockImplementation((object, camera, scene) => {
    if (object !== game.scene || !isMirrorTarget(renderer.renderTarget)) return compile(object, camera, scene)
    const { layers } = camera as THREE.Camera
    const drawn = new Set<string>()
    let lights = 0
    game.scene.traverse((child) => {
      if (!child.layers.test(layers)) return
      if ((child as Partial<THREE.Light>).isLight) lights += 1
      else if (child instanceof THREE.Mesh) drawn.add(nameOf(game, child))
    })
    compiles.push({
      task: here(),
      drawn: [...drawn],
      lights,
      read: reflectionOf(game, 'Puddle').node.value,
      into: (renderer.renderTarget as THREE.RenderTarget).texture,
    })
    return settle ? settle() : compile(object, camera, scene)
  })
  return compiles
}

const lightsOf = (game: Game): number => {
  let count = 0
  game.scene.traverse((object) => {
    if ((object as Partial<THREE.Light>).isLight) count += 1
  })
  return count
}

const maskedMeshes = (game: Game): THREE.Object3D[] => meshesUnder(game.scene).filter((mesh) => mesh.layers.mask === 0)

it('draws each reflection for real, filtered, in a task of its own, after every shadow map and off the canvas', async () => {
  const place = await compileYard([mirroring('Puddle', -2), mirroring('Mirror', 2)], { post: { ambientOcclusion: {} } })

  await expect(place.shown).resolves.toBe(true)

  const reflections = reflectionsIn(place.renders)
  expect(reflections.map((render) => drawnNames(place.game, render))).toEqual([['Wall'], ['Wall']])
  const [first, second] = reflections.map((render) => defined(place.tasks.get(render)))
  const maps = mapsIn(place)
  expect(maps.length).toBeGreaterThan(0)
  expect(defined(first)).toBeGreaterThan(Math.max(...maps.map((render) => defined(place.tasks.get(render)))))
  expect(defined(second)).toBeGreaterThan(defined(first))
  expect(reflectionOf(place.game, 'Puddle').node.value).toBe(reflections[0]?.target?.texture)
  expect(place.renders.filter(({ target }) => target === null)).toEqual([])
  place.game.dispose()
})

it('compiles what the mirrored camera draws, with every light, in a task before the draw, and leaves the layers as they were', async () => {
  const place = await compileYard([mirroring('Puddle')])
  const compiles = watchMirrorCompiles(place)

  await place.shown

  const [compiled, ...others] = compiles
  const [reflection] = reflectionsIn(place.renders)
  expect(others).toEqual([])
  expect(compiled?.drawn).toEqual(['Wall'])
  expect(compiled?.lights).toBe(lightsOf(place.game))
  // Nothing was drawn yet, and `node` reads no target that nobody drew.
  expect(compiled?.read).not.toBe(compiled?.into)
  expect(compiled?.into).toBe(reflection?.target?.texture)
  expect(defined(compiled?.task)).toBeGreaterThan(Math.max(...mapsIn(place).map((render) => defined(place.tasks.get(render)))))
  expect(defined(place.tasks.get(defined(reflection)))).toBeGreaterThan(defined(compiled?.task))
  expect(maskedMeshes(place.game)).toEqual([])
  place.game.dispose()
})

it('shows the scene with its layers as they were when the compile of the mirrored camera fails', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const place = await compileYard([mirroring('Puddle')])
  const compiles = watchMirrorCompiles(place, () => Promise.reject(new Error('shader lost')))

  await expect(place.shown).resolves.toBe(true)

  expect(compiles).toHaveLength(1)
  expect(warn).toHaveBeenCalled()
  expect(maskedMeshes(place.game)).toEqual([])
  expect(reflectionsIn(place.renders)).toEqual([])
  expect(reflectionOf(place.game, 'Puddle').node.value).not.toBe(compiles[0]?.into)
  place.game.dispose()
})

it('neither compiles nor draws a reflection disposed of during the wait', async () => {
  const place = await compileYard([mirroring('Puddle')])
  const compiles = watchMirrorCompiles(place)
  const open = holdCompiles()
  await compiling(place.game)

  reflectionOf(place.game, 'Puddle').dispose()
  open()
  await expect(place.shown).resolves.toBe(true)

  expect(compiles).toEqual([])
  expect(reflectionsIn(place.renders)).toEqual([])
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
  // The far wall goes first, to be there as the reflection chooses.
  const place = await compileYard([boxAt('Wall', 500), mirroring('Puddle', 500)])
  const compiles = watchMirrorCompiles(place)
  await expect(place.shown).resolves.toBe(true)
  expect(compiles).toEqual([])
  expect(reflectionsIn(place.renders)).toEqual([])
  place.renders.length = 0

  place.game.camera.position.x += 500
  renderFrame(place.game)

  const [reflection, ...others] = reflectionsIn(place.renders)
  expect(others).toEqual([])
  expect(drawnNames(place.game, defined(reflection))).toEqual(['Wall'])
  // Before the picture, which reads it.
  const picture = place.renders.findIndex((render) => render.scene === place.game.scene && render.camera === (place.game.camera as unknown))
  expect(place.renders.indexOf(defined(reflection))).toBeLessThan(picture)
  expect(reflectionOf(place.game, 'Puddle').node.value).toBe(reflection?.target?.texture)
  place.game.dispose()
})
