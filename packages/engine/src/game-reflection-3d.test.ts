// @vitest-environment happy-dom
// A Game's reflections (issue #553, ADR 0091): where they are drawn in a frame, from what and until when.
import * as THREE from 'three/webgpu'
import RenderContexts from 'three/src/renderers/common/RenderContexts.js'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Model } from './components/model.js'
import type { Game } from './game.js'
import { createReflection3d } from './reflection-3d.js'
import type { SceneEntityJson, ScenePostJson } from './scene.js'
import { fakeRendering } from './test-renderer.js'
import { boxAt, puddle, reflectionStage, reflectionsIn, type Render, type ReflectionStage, type StageOptions } from './test-reflection-3d.js'
import { use3dTestEnvironment } from './test-game-3d.js'
import { drawnAt } from './test-model-copies.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

const YARD: SceneEntityJson[] = [puddle(), boxAt('Hero', 0)]

async function yard(options: StageOptions = {}, entities = YARD): Promise<ReflectionStage> {
  const stage = await reflectionStage(entities, options)
  createReflection3d(stage.game, stage.entity('Puddle'))
  return stage
}

const EFFECTS: [string, ScenePostJson | undefined][] = [
  ['no Post Effect', undefined],
  ['a vignette', { vignette: { intensity: 0.5, radius: 0.8 } }],
  ['ambient occlusion', { ambientOcclusion: {} }],
  ['high dynamic range and ambient occlusion', { hdr: true, ambientOcclusion: {} }],
]

it.each(EFFECTS)('draws the reflection first of all in a frame with %s', async (_name, post) => {
  const place = await yard({ render: post ? { post } : {} })

  const renders = place.frame()

  expect(reflectionsIn(renders)).toEqual([renders[0]])
  expect(renders.length).toBeGreaterThan(1)
})

it('shares nothing three builds with a frame of another context, in high dynamic range with occlusion and no MSAA', async () => {
  const contexts = new Map<string, Set<unknown>>()
  const three = new RenderContexts({ getClearDepth: () => 1, getClearStencil: () => 0 })
  const place = await yard({ render: { post: { hdr: true, ambientOcclusion: {} } }, game: { antialias: false } })
  const watched = fakeRendering.onRender
  fakeRendering.onRender = (scene, camera) => {
    // The surfaces of the occlusion are drawn with one material of their own, and a quad is no part of the scene.
    if (scene === place.game.scene && place.game.scene.overrideMaterial === null) {
      const { stateKey } = three.get(place.renderer.renderTarget as object | null, null, 0, camera)
      const built = contexts.get(stateKey) ?? new Set()
      contexts.set(stateKey, built.add(place.renderer.contextNode))
    }
    watched?.(scene, camera)
  }

  place.frame()
  place.frame()

  expect([...contexts.values()].map((built) => built.size)).toEqual([1, 1])
})

it('is drawn from where an interpolated frame draws its surface', async () => {
  const place = await yard({ game: { interpolate: true } })
  place.game.onUpdate(() => {
    place.entity('Puddle').position.y -= 1
  })
  // A spawned entity is drawn where it is until its second step.
  place.frame(stepFrame)
  vi.spyOn(place.game, 'stepFraction', 'get').mockReturnValue(0.5)

  const [render] = reflectionsIn(place.frame(stepFrame))

  expect(place.entity('Puddle').position.y).toBe(-2)
  // The camera stands at y 5, and the surface is drawn half way between its last two places, at y -1.5.
  expect(render?.camera.position.y).toBeCloseTo(-8)
})

it('draws the fog of the scene, also in the first frame after it changes', async () => {
  const fogs: { mirrored: boolean; fog: unknown }[] = []
  const place: ReflectionStage = await yard({
    look: (_object, render) => {
      if (render.scene === place.game.scene) fogs.push({ mirrored: reflectionsIn([render]).length === 1, fog: place.game.scene.fogNode })
    },
  })
  place.frame()

  for (const kind of ['linear', 'exponential'] as const) {
    place.game.lighting.fog = { kind }
    fogs.length = 0
    place.frame()

    const shown = fogs.filter(({ mirrored }) => mirrored).map(({ fog }) => fog)
    expect(shown.length).toBeGreaterThan(0)
    for (const fog of shown) expect(fog).toBe(place.game.scene.fogNode)
    expect(place.game.scene.fogNode).toBeTruthy()
  }
})

const isCopies = (object: THREE.Object3D): object is THREE.InstancedMesh => object instanceof THREE.InstancedMesh

/** The x of the copies of the Flock that the picture of a frame draws, and how many it counts. */
async function flockSeen(isReflecting: boolean): Promise<{ drawn: number[][]; count: number | undefined }> {
  // One copy in view, and one high over the picture, which the mirrored camera looks away from.
  const flock: SceneEntityJson = { name: 'Flock', components: [{ type: 'Model', props: { shape: 'box', copies: '1 1 0 0 0 0 1 1 1;2 40 0 0 0 0 1 1 1;-2 1 0 0 0 0 1 1 1' } }] }
  const drawn: number[][] = []
  const place: ReflectionStage = await reflectionStage([puddle(), flock], {
    look: (object, render: Render) => {
      if (isCopies(object) && render.camera === place.game.camera) drawn.push(drawnAt(object))
    },
  })
  if (isReflecting) createReflection3d(place.game, place.entity('Puddle'))
  place.frame()
  return { drawn, count: place.entity('Flock').get(Model)?.copyCount?.drawn }
}

it('leaves the picture the copies of a Model that it had, and their count', async () => {
  const plain = await flockSeen(false)
  document.body.innerHTML = ''

  expect(await flockSeen(true)).toEqual(plain)
  expect(plain.count).toBe(2)
})

/** Counts the render targets of a reflection that were freed: the one it draws into and the empty one. */
async function freedBy(end: (game: Game, place: ReflectionStage) => void): Promise<{ freed: number; left: string[] }> {
  const place = await reflectionStage(YARD)
  const before = fakeRendering.renderTargets.length
  createReflection3d(place.game, place.entity('Puddle'))
  const [render] = reflectionsIn(place.frame())
  const targets = [defined(render?.target), ...fakeRendering.renderTargets.slice(before) as THREE.RenderTarget[]]
  let freed = 0
  for (const target of targets) target.addEventListener('dispose', () => { freed += 1 })
  const surface = place.entity('Puddle')
  end(place.game, place)
  return { freed, left: surface.node.children.map(({ name }) => name).filter((name) => name === 'waica:reflection') }
}

it.each<[string, (game: Game) => void]>([
  ['the scene is unloaded', (game) => game.unloadScene()],
  ['the Game is disposed', (game) => game.dispose()],
  ['its surface is destroyed, on the next Simulation Step', (game) => {
    game.find('Puddle')?.destroy()
    stepFrame(game)
  }],
])('frees its render targets once %s', async (_name, end) => {
  expect(await freedBy(end)).toEqual({ freed: 2, left: [] })
})

it('a scene with no reflection renders once per frame, as it did, and makes no render target', async () => {
  const place = await reflectionStage(YARD)
  const hook = vi.spyOn(place.renderer, 'setRenderObjectFunction')

  for (const run of [renderFrame, stepFrame]) expect(place.frame(run).map(({ target }) => target)).toEqual([null])

  expect(hook).not.toHaveBeenCalled()
  expect(fakeRendering.renderTargets).toEqual([])
})
