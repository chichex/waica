// @vitest-environment happy-dom
// A Game that goes from one 3D scene to another, or fails to, with three's own count of its shader programs (issue #488,
// ADR 0080). scene-programs.test.ts has the rule itself.
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Model } from './components/model.js'
import type { Game } from './game.js'
import { loadScene, type SceneJson } from './scene.js'
import { REPLACED_SCENE_STEPS } from './sprite-batches.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { CountedPrograms } from './test-pipelines.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { meshes, stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

const REGISTRY = registryOf({ Model })

/** A 3D scene with a box of each color. */
function boxes(colors: readonly number[], render?: SceneJson['render']): SceneJson {
  return scene3d(colors.map((color) => ({ name: `Box ${color}`, components: [{ type: 'Model', props: { shape: 'box', color } }] })), render)
}

/** Gives the fake renderer three's own count of shader programs, with one for each color a box is drawn in. */
function countPrograms(game: Game): CountedPrograms {
  const gpu = new CountedPrograms()
  Object.assign(lastFakeRenderer(), { _pipelines: gpu.pipelines })
  const drawn = new WeakSet<THREE.Material>()
  fakeRendering.onRender = () => {
    for (const { mesh: { material } } of meshes(game)) {
      if (!(material instanceof THREE.MeshStandardNodeMaterial) || drawn.has(material)) continue
      drawn.add(material)
      material.addEventListener('dispose', gpu.draw(material.color.getHexString()))
    }
  }
  return gpu
}

function play(game: Game, steps: number): void {
  for (let step = 0; step < steps; step += 1) stepFrame(game)
}

it('compiles nothing again when a scene restarts, nor for what it destroyed, and frees every program at unloadScene()', async () => {
  const { game } = await ready3dGame()
  const gpu = countPrograms(game)
  const level = boxes([0xff0000, 0x00ff00])
  loadScene(game, level, REGISTRY)
  play(game, 2)
  defined(game.entities[0]).destroy()
  play(game, 2)

  loadScene(game, level, REGISTRY)
  play(game, REPLACED_SCENE_STEPS)
  expect(gpu.compiled).toEqual(['ff0000', '00ff00'])
  expect(gpu.freed).toEqual([])

  game.unloadScene()
  expect(gpu.uses).toEqual([])
  game.dispose()
})

it('frees what waited when a load throws, with the very error of the load, and goes back to the last scene at no cost', async () => {
  const { game } = await ready3dGame()
  const gpu = countPrograms(game)
  loadScene(game, boxes([0xff0000]), REGISTRY)
  play(game, 2)
  loadScene(game, boxes([0x00ff00], { lighting: { environment: {} } }), REGISTRY)
  play(game, REPLACED_SCENE_STEPS)
  expect(gpu.freed).toEqual([])
  const freeEnvironment = vi.spyOn(defined(fakeRendering.prefilters[0]).target as THREE.CubeRenderTarget, 'dispose')

  const failure = new Error('unreadable entities')
  const broken: SceneJson = {
    waicaScene: 3,
    get entities(): never {
      throw failure
    },
  }
  expect(() => loadScene(game, broken, REGISTRY)).toThrow(failure)
  expect(gpu.freed).toEqual(['ff0000'])
  expect(freeEnvironment).toHaveBeenCalledTimes(1)

  loadScene(game, boxes([0x00ff00]), REGISTRY)
  play(game, 2)
  expect(gpu.compiled).toEqual(['ff0000', '00ff00'])
  game.dispose()
})
