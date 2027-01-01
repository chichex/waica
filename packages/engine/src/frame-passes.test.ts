// @vitest-environment happy-dom
// The shadow maps drawn aside before a compiled scene shows (ADR 0089). Its compiles: lit-frame.test.ts.
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { flush } from './assets/test-helpers.js'
import type { Game } from './game.js'
import type { SceneRenderJson } from './scene.js'
import { registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { gameInCave, namedMesh, sceneCompiles } from './test-scene-compile.js'
import { PointLight } from './components/point-light.js'
import { Sun } from './components/sun.js'

use3dTestEnvironment()

const REGISTRY = registryOf({ Sun, PointLight })
const lamp = (name: string, x: number) => ({ name, position: [x, 2, 2] as [number, number, number], components: [{ type: 'PointLight' }] })

/** Loads the yard compiled, with a SpotLight of the game's own added to the scene by hand. */
async function compileYard(render: SceneRenderJson, entities = [{ name: 'Sun', components: [{ type: 'Sun' }] }, lamp('Lamp', 0)]) {
  const yard = scene3d(entities, render)
  const { game } = await gameInCave({ yard, cave: scene3d([]) }, REGISTRY)
  const shown = game.loadSceneCompiled('yard')
  const own = new THREE.SpotLight()
  own.castShadow = true
  game.scene.add(own)
  return { game, shown }
}

/** Every map a light of the scene reads. */
function mapsOf(game: Game): THREE.LightShadow[] {
  const maps = new Set<THREE.LightShadow>()
  game.scene.traverse((object) => {
    const { shadow } = object as THREE.Object3D & { shadow?: THREE.LightShadow }
    if (!shadow || !object.castShadow) return
    const read: THREE.LightShadow[] = []
    shadow.shadowNode?.traverse((node) => {
      if (node instanceof THREE.ShadowNode) read.push((node as THREE.ShadowNode & { shadow: THREE.LightShadow }).shadow)
    })
    for (const map of read.length > 0 ? read : [shadow]) maps.add(map)
  })
  return [...maps]
}

const flagsOf = (maps: readonly THREE.LightShadow[]): boolean[][] => maps.map(({ autoUpdate, needsUpdate }) => [autoUpdate, needsUpdate])

interface ShadowDraw {
  drawn: THREE.LightShadow[]
  sameTask: boolean
}

/** The draws aside from the canvas, with the maps three would draw in each and whether the one before was in its task. */
function watchDraws(game: Game): ShadowDraw[] {
  const draws: ShadowDraw[] = []
  let sameTask = false
  fakeRendering.onRender = () => {
    if (lastFakeRenderer().renderTarget === null) return
    draws.push({ drawn: mapsOf(game).filter((map) => map.autoUpdate || map.needsUpdate), sameTask })
    sameTask = true
    setTimeout(() => {
      sameTask = false
    }, 0)
  }
  return draws
}

it.each([
  { how: 'a map of its own', shadows: { quality: 'medium' as const }, count: 3 },
  // Two lamps share one map of their kind; the Sun and the game's own SpotLight keep theirs.
  { how: 'maps shared under maxLights', shadows: { quality: 'medium' as const, maxLights: 1 }, count: 3 },
])('draws each shadow map alone, off the canvas and in a task of its own, with $how', async ({ shadows, count }) => {
  const entities = [{ name: 'Sun', components: [{ type: 'Sun' }] }, lamp('Lamp', -1), ...('maxLights' in shadows ? [lamp('Other', 1)] : [])]
  const { game, shown } = await compileYard({ shadows }, entities)
  const draws = watchDraws(game)

  await expect(shown).resolves.toBe(true)

  expect(draws.map(({ drawn }) => drawn.length)).toEqual(Array.from({ length: count }, () => 1))
  expect(new Set(draws.flatMap(({ drawn }) => drawn)).size).toBe(count)
  expect(draws.every(({ sameTask }) => !sameTask)).toBe(true)
  // Compiled for the canvas and for the target the maps are drawn with.
  expect(sceneCompiles(game)).toBe(2)
  expect(fakeRendering.draws.filter(({ target }) => target === null)).toEqual([])
  game.dispose()
})

it.each([{ fails: false }, { fails: true }])('leaves every map as it was after each draw (fails: $fails)', async ({ fails }) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { game, shown } = await compileYard({})
  fakeRendering.onRender = () => {
    if (lastFakeRenderer().renderTarget === null || !fails) return
    fakeRendering.onRender = null
    throw new Error('shadow lost')
  }

  await expect(shown).resolves.toBe(true)

  expect(flagsOf(mapsOf(game))).toEqual(mapsOf(game).map(() => [true, false]))
  expect(mapsOf(game)).toHaveLength(3)
  game.dispose()
})

it('draws the shadow maps with the context the frame draws the scene with, as the occlusion has it', async () => {
  const { game, shown } = await compileYard({ post: { ambientOcclusion: {} } })
  const shaded: boolean[] = []
  fakeRendering.onRender = (scene) => {
    if (scene === game.scene) shaded.push('getAO' in lastFakeRenderer().contextNode.value)
  }

  await shown

  // The first is the occlusion's own draw of the surfaces, which has no context of its own.
  expect(shaded).toEqual([false, true, true, true])
  game.dispose()
})

it('draws the occlusion and the shadow maps with nothing culled, and culls again after each', async () => {
  const { game, shown } = await compileYard({ post: { ambientOcclusion: {} } })
  const far = namedMesh('far')
  far.position.x = 1000
  game.scene.add(far)
  const culled: boolean[] = []
  fakeRendering.onRender = (scene) => {
    if (scene === game.scene) culled.push(far.frustumCulled)
  }

  await shown

  // The occlusion's draw of the surfaces and one for each of the three maps.
  expect(culled).toEqual([false, false, false, false])
  expect(far.frustumCulled).toBe(true)
  game.dispose()
})

it.each(['unloadScene', 'dispose'] as const)('draws no further shadow map after %s', async (method) => {
  const { game, shown } = await compileYard({})
  const aside: unknown[] = []
  fakeRendering.onRender = () => {
    if (lastFakeRenderer().renderTarget === null) return
    aside.push(lastFakeRenderer().renderTarget)
    game[method]()
  }

  await expect(shown).resolves.toBe(false)
  for (let turn = 0; turn < 4; turn += 1) await flush()

  expect(aside).toHaveLength(1)
  if (method === 'unloadScene') game.dispose()
})

it.each([
  { how: 'frees the target of a scene that goes straight to the canvas', render: {}, targets: 1 },
  // The Post Effects' own, which stays, and the one the last quad is drawn into.
  { how: 'keeps the Post Effects\' target of a scene that uses it', render: { post: { vignette: { intensity: 0.5, radius: 0.5 } } }, targets: 2 },
])('$how once it has drawn ahead', async ({ render, targets }) => {
  const { game, shown } = await compileYard(render)
  const drawnInto = new Set<THREE.RenderTarget>()
  let disposed = 0
  fakeRendering.onRender = () => {
    const target = lastFakeRenderer().renderTarget as THREE.RenderTarget | null
    if (!target || drawnInto.has(target)) return
    drawnInto.add(target)
    target.addEventListener('dispose', () => {
      disposed += 1
    })
  }

  await shown

  expect(drawnInto.size).toBe(targets)
  expect(disposed).toBe(1)
  game.dispose()
})

it('draws nothing aside for a scene with shadows off', async () => {
  const { game, shown } = await compileYard({ shadows: { quality: 'off' } })

  await shown

  expect(fakeRendering.draws).toEqual([])
  expect(sceneCompiles(game)).toBe(1)
  game.dispose()
})
