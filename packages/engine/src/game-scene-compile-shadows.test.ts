// @vitest-environment happy-dom
// The drawings ahead of `game.loadSceneCompiled()` over the shadow nodes that keep what stands still (ADR 0089, ADR 0090):
// they run outside a frame of the engine, with three's own nodes drawing over the fake renderer.
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Model } from './components/model.js'
import { PointLight } from './components/point-light.js'
import { SpotLight } from './components/spot-light.js'
import { Sun } from './components/sun.js'
import type { Game } from './game.js'
import type { SceneEntityJson, SceneShadowsJson } from './scene.js'
import { meshesUnder, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { lastFakeRenderer } from './test-renderer.js'
import { gameInCave } from './test-scene-compile.js'
import { renderFrame } from './test-sprite-batches.js'
import { drawShadowMap, opsByName, watchShadows, type ShadowOp } from './test-still-shadows.js'

use3dTestEnvironment()

const REGISTRY = registryOf({ Model, Sun, PointLight, SpotLight })
const box = (name: string, x: number): SceneEntityJson => ({ name, position: [x, 0, 0], components: [{ type: 'Model', props: { shape: 'box' } }] })
const light = (type: string, name: string, x: number): SceneEntityJson =>
  ({ name, position: [x, 6, 3], components: [{ type, props: type === 'Sun' ? {} : { intensity: 10, distance: 30 } }] })

/** The shadow nodes the lights of the scene read, each once, with a map that three would draw now. */
function dueNodes(game: Game): THREE.ShadowNode[] {
  const nodes = new Set<THREE.ShadowNode>()
  game.scene.traverse((object) => {
    const { shadow } = object as THREE.Object3D & { shadow?: THREE.LightShadow }
    if (!shadow || !object.castShadow) return
    shadow.shadowNode?.traverse((node) => {
      if (node instanceof THREE.ShadowNode) nodes.add(node)
    })
  })
  return [...nodes].filter((node) => {
    const { autoUpdate, needsUpdate } = (node as unknown as { shadow: THREE.LightShadow }).shadow
    return autoUpdate || needsUpdate
  })
}

/** Whether one draw of a map was of all of it: each face drawn over a clear, and nothing copied from a still map. */
function drawnWhole(ops: readonly ShadowOp[]): boolean {
  // A cube map clears each face by hand and draws it with autoClear off.
  const cleared = (op: ShadowOp, index: number): boolean => op.kind !== 'draw' || op.autoClear || ops[index - 1]?.kind === 'clear'
  return ops.some((op) => op.kind === 'draw') && ops.every((op, index) => op.kind !== 'copy' && cleared(op, index))
}

it.each<{ how: string; shadows: SceneShadowsJson }>([
  { how: 'maps of their own', shadows: {} },
  { how: 'maps shared under maxLights', shadows: { maxLights: 2 } },
])('draws every map whole ahead, outside a frame, and whole again in the first visible frame: $how', async ({ shadows }) => {
  const yard = scene3d([light('Sun', 'Sun', 0), light('PointLight', 'Lamp', -2), light('SpotLight', 'Beam', 2), box('Wall', 0), box('Stone', 1.5)], { shadows })
  const { game } = await gameInCave({ yard, cave: scene3d([]) }, REGISTRY)
  const renderer = lastFakeRenderer()
  const draws: { aside: boolean; casters: number; whole: boolean }[] = []
  const ops = watchShadows(renderer, (scene, camera) => {
    const aside = renderer.renderTarget !== null
    for (const node of dueNodes(game)) {
      const from = ops.length
      drawShadowMap(node, { renderer, scene, camera })
      const done = ops.slice(from)
      // A PointLight draws six faces: a caster is counted once however many see it.
      const casters = new Set(done.flatMap((op) => (op.kind === 'draw' ? op.objects : [])))
      draws.push({ aside, casters: casters.size, whole: drawnWhole(done) })
    }
  })

  await expect(game.loadSceneCompiled('yard')).resolves.toBe(true)
  const ahead = draws.splice(0)
  ops.length = 0
  renderFrame(game)

  const casters = meshesUnder(game.scene).filter((mesh) => mesh.castShadow).length
  const everyMap = [{ casters, whole: true }, { casters, whole: true }, { casters, whole: true }]
  expect(casters).toBe(2)
  expect(ahead).toEqual(everyMap.map((map) => ({ aside: true, ...map })))
  expect(draws).toEqual(everyMap.map((map) => ({ aside: false, ...map })))
  expect(opsByName(ops)).not.toContain('copy')
  game.dispose()
})
