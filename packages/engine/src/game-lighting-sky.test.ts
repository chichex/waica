// @vitest-environment happy-dom
// `game.lighting.sky` (issue #481): what a game reads of its scene's sky and changes live.
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { loadScene, type SceneJson, type SceneRenderJson, type SceneSkyJson } from './scene.js'
import { scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { makeGame, readyGame, renderFrame } from './test-sprite-batches.js'

use3dTestEnvironment()

const REGISTRY = { components: {} }
const FACES = ['px.png', 'nx.png', 'py.png', 'ny.png', 'pz.png', 'nz.png']
const NIGHT = { image: 'night.png', faces: null, rotation: 0, intensity: 1 }

/** A 3D scene with this sky, or without the block. */
const under = (sky?: SceneSkyJson): SceneJson => scene3d([], sky ? { lighting: { sky } } : {})

it('reads what the 3D scene declares, with the defaults of what it leaves out, without exposing its own state', () => {
  const game = makeGame()
  loadScene(game, under({ faces: FACES, rotation: 90 }), REGISTRY)
  const read = game.lighting.sky
  expect(read).toEqual({ image: null, faces: FACES, rotation: 90, intensity: 1 })
  read?.faces?.reverse()
  if (read) read.rotation = 0
  expect(game.lighting.sky).toEqual({ image: null, faces: FACES, rotation: 90, intensity: 1 })
  expect(FACES[0]).toBe('px.png')
  game.dispose()
})

it('changes field by field, clamped, one picture in place of the other, and ignores what it cannot read', () => {
  const game = makeGame()
  loadScene(game, under({ image: 'night.png' }), REGISTRY)
  for (const [change, expected] of [
    [{ rotation: 400 }, { rotation: 400 }],
    [{ intensity: 9 }, { intensity: 4 }],
    [{ intensity: Number.NaN, rotation: Number.POSITIVE_INFINITY }, {}],
    [{ faces: FACES }, { image: null, faces: FACES }],
    [{ faces: FACES.slice(1), intensity: 2 }, { intensity: 2 }],
    [{ image: 'day.png' }, { image: 'day.png', faces: null }],
    [{ image: '' }, {}],
  ] as const) {
    const before = game.lighting.sky
    game.lighting.sky = change
    expect(game.lighting.sky).toEqual({ ...before, ...expected })
  }
  game.dispose()
})

it('goes away with null and comes to a 3D scene that declares none, with the defaults of what it leaves out', () => {
  const game = makeGame()
  loadScene(game, under(), REGISTRY)
  expect(game.lighting.sky).toBeNull()
  game.lighting.sky = { image: 'night.png' }
  expect(game.lighting.sky).toEqual(NIGHT)
  game.lighting.sky = null
  expect(game.lighting.sky).toBeNull()
  game.dispose()
})

it.each<SceneSkyJson>([{ image: 'night.png', rotation: 30 }, { faces: FACES, intensity: 2 }])('takes back what it read, whole or with a field changed: %j', (declared) => {
  const game = makeGame()
  loadScene(game, under(declared), REGISTRY)
  const read = game.lighting.sky
  for (const other of [{ image: 'day.png', rotation: 5 }, { faces: [...FACES].reverse() }, null]) {
    game.lighting.sky = other
    game.lighting.sky = read
    expect(game.lighting.sky).toEqual(read)
  }
  game.lighting.sky = { ...game.lighting.sky, rotation: 90 }
  expect(game.lighting.sky).toEqual({ ...read, rotation: 90 })
  game.dispose()
})

it('changes to the other picture from a copy of the sky it read', () => {
  const game = makeGame()
  loadScene(game, under({ image: 'night.png', rotation: 30 }), REGISTRY)
  game.lighting.sky = { ...game.lighting.sky, faces: FACES }
  expect(game.lighting.sky).toEqual({ image: null, faces: FACES, rotation: 30, intensity: 1 })
  game.lighting.sky = { ...game.lighting.sky, image: 'day.png' }
  expect(game.lighting.sky).toEqual({ image: 'day.png', faces: null, rotation: 30, intensity: 1 })
  game.dispose()
})

it('ignores six faces with some never set', () => {
  const game = makeGame()
  loadScene(game, under({ image: 'night.png' }), REGISTRY)
  const faces = new Array<string>(6)
  faces[0] = 'px.png'
  game.lighting.sky = { faces }
  expect(game.lighting.sky).toEqual(NIGHT)
  game.dispose()
})

it('is the one of each scene: the next scene has what it declares, and an unload leaves none', () => {
  const game = makeGame()
  loadScene(game, under({ image: 'night.png' }), REGISTRY)
  game.lighting.sky = { image: 'day.png', rotation: 45 }
  loadScene(game, under({ image: 'night.png' }), REGISTRY)
  expect(game.lighting.sky).toEqual(NIGHT)
  loadScene(game, under(), REGISTRY)
  expect(game.lighting.sky).toBeNull()

  loadScene(game, under({ image: 'night.png' }), REGISTRY)
  game.unloadScene()
  expect(game.lighting.sky).toBeNull()
  game.dispose()
})

it.each<{ where: string; render: SceneRenderJson }>([
  { where: 'a 2D scene', render: {} },
  { where: 'a 2D scene that declares it', render: { lighting: { sky: { image: 'night.png' } } } },
])('is ignored in $where, with one warning per scene', async ({ render }) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const game = await readyGame()
  for (const times of [1, 2]) {
    loadScene(game, { waicaScene: 3, render, entities: [] }, REGISTRY)
    game.lighting.sky = { image: 'day.png' }
    game.lighting.sky = { rotation: 5 }
    renderFrame(game)
    expect(game.lighting.sky).toBeNull()
    expect(game.scene.backgroundNode).toBeUndefined()
    expect(warn.mock.calls).toEqual(Array(times).fill(['[waica] lighting.sky needs a 3D scene; it is ignored']))
  }
  expect(game.assets.status).toEqual({ pending: 0, loaded: 0, failed: 0 })
  game.dispose()
})
