// @vitest-environment happy-dom
// `game.lighting.fog` (issue #476): what a game reads of its scene's fog and changes live, and when three gets it.
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { loadScene, type SceneFogJson, type SceneJson, type SceneRenderJson } from './scene.js'
import { scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { makeGame, readyGame, renderFrame } from './test-sprite-batches.js'

use3dTestEnvironment()

const REGISTRY = { components: {} }
const DEFAULT = { kind: 'linear', color: null, near: 20, far: 100 }

/** A 3D scene with this fog, or without the block. */
const foggy = (fog?: SceneFogJson): SceneJson => scene3d([], fog ? { lighting: { fog } } : {})

it('reads what the 3D scene declares, with the defaults of what it leaves out, without exposing its own state', () => {
  const game = makeGame()
  loadScene(game, foggy({ near: 5 }), REGISTRY)
  const read = game.lighting.fog
  expect(read).toEqual({ ...DEFAULT, near: 5 })
  if (read) read.color = '#ff0000'
  expect(game.lighting.fog).toEqual({ ...DEFAULT, near: 5 })
  game.dispose()
})

it('changes field by field, clamped, its color as text, a number or the background, and ignores what it cannot read', () => {
  const game = makeGame()
  loadScene(game, foggy({}), REGISTRY)
  for (const [change, expected] of [
    [{ near: 10 }, { near: 10 }],
    [{ far: -4 }, { far: 0 }],
    [{ far: Number.NaN, color: 0x102030 }, { color: '#102030' }],
    [{ color: 'dark' }, {}],
    [{ color: 0x1000000 }, {}],
    [{ color: '#AABBCC' }, { color: '#aabbcc' }],
    [{ color: null }, { color: null }],
  ] as const) {
    const before = game.lighting.fog
    game.lighting.fog = change
    expect(game.lighting.fog).toEqual({ ...before, ...expected })
  }
  game.dispose()
})

it('changes to the other kind with its defaults and the color it had', () => {
  const game = makeGame()
  loadScene(game, foggy({ color: '#102030', near: 1, far: 2 }), REGISTRY)
  game.lighting.fog = { kind: 'exponential' }
  expect(game.lighting.fog).toEqual({ kind: 'exponential', color: '#102030', density: 0.02 })
  game.lighting.fog = { density: 0.5, near: 7 }
  expect(game.lighting.fog).toEqual({ kind: 'exponential', color: '#102030', density: 0.5 })
  game.lighting.fog = { kind: 'linear' }
  expect(game.lighting.fog).toEqual({ ...DEFAULT, color: '#102030' })
  game.dispose()
})

it('goes off with null and on in a 3D scene that declares none, which three sees in the next frame', async () => {
  const game = await readyGame()
  loadScene(game, foggy(), REGISTRY)
  renderFrame(game)
  expect(game.lighting.fog).toBeNull()
  expect(game.scene.fogNode).toBeUndefined()

  game.lighting.fog = {}
  renderFrame(game)
  expect(game.lighting.fog).toEqual(DEFAULT)
  expect(game.scene.fogNode).toBeTruthy()

  game.lighting.fog = null
  renderFrame(game)
  expect(game.lighting.fog).toBeNull()
  expect(game.scene.fogNode).toBeNull()
  game.dispose()
})

it('is the one of each scene: the next scene has what it declares, and an unload leaves none', async () => {
  const game = await readyGame()
  const enter = (scene: SceneJson): void => {
    loadScene(game, scene, REGISTRY)
    renderFrame(game)
  }
  enter(foggy({ far: 40 }))
  expect(game.scene.fogNode).toBeTruthy()
  game.lighting.fog = { near: 3, far: 9 }
  enter(foggy({ kind: 'exponential' }))
  expect(game.lighting.fog).toEqual({ kind: 'exponential', color: null, density: 0.02 })
  expect(game.scene.fogNode).toBeTruthy()
  enter(foggy())
  expect([game.lighting.fog, game.scene.fogNode]).toEqual([null, null])

  enter(foggy({}))
  game.unloadScene()
  renderFrame(game)
  expect([game.lighting.fog, game.scene.fogNode]).toEqual([null, null])
  game.dispose()
})

it.each<{ where: string; render: SceneRenderJson }>([
  { where: 'a 2D scene', render: {} },
  { where: 'a 2D scene that declares it', render: { lighting: { fog: {} } } },
])('is ignored in $where, with one warning per scene', async ({ render }) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const game = await readyGame()
  for (const times of [1, 2]) {
    loadScene(game, { waicaScene: 3, render, entities: [] }, REGISTRY)
    game.lighting.fog = { near: 5 }
    game.lighting.fog = { near: 6 }
    renderFrame(game)
    expect(game.lighting.fog).toBeNull()
    expect(game.scene.fogNode).toBeUndefined()
    expect(warn.mock.calls).toEqual(Array(times).fill(['[waica] lighting.fog needs a 3D scene; it is ignored']))
  }
  game.dispose()
})
