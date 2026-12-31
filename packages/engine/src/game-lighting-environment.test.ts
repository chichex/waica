// @vitest-environment happy-dom
// `game.lighting.environment` (issue #447): what a game reads of its scene's Environment Light and changes live.
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { loadScene, type SceneJson, type SceneRenderJson } from './scene.js'
import { scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { makeGame } from './test-sprite-batches.js'

use3dTestEnvironment()

/** A 3D scene with this environment block. */
const surrounded = (environment: { image?: string; intensity?: number }): SceneJson => scene3d([], { lighting: { environment } })

it('reads what the 3D scene declares, its image resolved by the registry, without exposing its own state', () => {
  const game = makeGame()
  const scene = surrounded({ image: 'src/art/sky.png', intensity: 2 })
  loadScene(game, scene, { components: {}, resolveAsset: (uri) => `/built/${uri}` })
  const read = game.lighting.environment
  expect(read).toEqual({ image: '/built/src/art/sky.png', intensity: 2 })
  if (read) read.intensity = 0
  expect(game.lighting.environment).toMatchObject({ intensity: 2 })
  expect(scene.render?.lighting?.environment?.image).toBe('src/art/sky.png')
  game.dispose()
})

it('never hands the resolver an empty image nor one that is no text', () => {
  const game = makeGame()
  const resolveAsset = vi.fn((uri: string) => uri)
  const unreadable: Record<string, unknown> = { image: 7 }
  for (const environment of [{}, { image: '' }, unreadable]) {
    loadScene(game, surrounded(environment), { components: {}, resolveAsset })
    expect(game.lighting.environment).toEqual({ image: null, intensity: 1 })
  }
  expect(resolveAsset).not.toHaveBeenCalled()
  game.dispose()
})

it('changes its intensity live, clamped, and ignores an unreadable one', () => {
  const game = makeGame()
  loadScene(game, surrounded({ intensity: 0.5 }), { components: {} })
  for (const [intensity, expected] of [[3, 3], [Number.NaN, 3], [9, 4], [-1, 0]] as const) {
    game.lighting.environment = { intensity }
    expect(game.lighting.environment).toEqual({ image: null, intensity: expected })
  }
  game.dispose()
})

it.each<{ where: string; render: SceneRenderJson }>([
  { where: 'a 3D scene that declares none', render: { space: '3d' } },
  { where: 'a 2D scene', render: {} },
  { where: 'a 2D scene that declares it', render: { lighting: { environment: {} } } },
])('is null in $where, and a write to it does nothing', ({ render }) => {
  const game = makeGame()
  loadScene(game, { waicaScene: 3, render, entities: [] }, { components: {} })
  game.lighting.environment = { intensity: 2 }
  expect(game.lighting.environment).toBeNull()
  game.dispose()
})

it('ends with its scene', () => {
  const game = makeGame()
  loadScene(game, surrounded({}), { components: {} })
  expect(game.lighting.environment).not.toBeNull()
  game.unloadScene()
  expect(game.lighting.environment).toBeNull()
  game.dispose()
})
