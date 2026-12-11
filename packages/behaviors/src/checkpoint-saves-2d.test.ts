// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Game, MemorySaveBackend, resetRegistries, StateMachine, type SceneJson } from '@waica/engine'
import { resetFakeRendering } from '../../engine/src/test-renderer.js'
import { defined } from '../../engine/src/test-support.js'
import { Checkpoint } from './checkpoint.js'
import { Respawnable } from './respawnable.js'

// Issue #300 (review of PR #310): restoring a checkpoint in 2D moves the
// player, and a 2D camera that follows the player starts on it, as when the
// scene loaded, instead of easing across the level from the scene's start.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

const LEVEL: SceneJson = {
  waicaScene: 3,
  camera: { follow: 'Player', smoothing: 0.2 },
  entities: [
    { name: 'Player', position: [0, 0], components: [{ type: 'StateMachine', props: { role: 'player' } }, { type: 'Respawnable' }] },
    { name: 'Flag', position: [40, 2], components: [{ type: 'Checkpoint' }] },
  ],
}

function makeGame(): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, saves: { backend: new MemorySaveBackend() } })
  game.registerSceneCatalog({ scenes: { main: LEVEL }, registry: { components: { StateMachine, Respawnable, Checkpoint } } })
  return game
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  // The bare 'player' role has no state code here: its warning is not what this checks.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetRegistries()
  resetFakeRendering()
})

it('starts a following 2D camera on the player a restored checkpoint moved', () => {
  const played = makeGame()
  played.loadSceneByName('main')
  defined(defined(played.find('Flag')).get(Checkpoint)).onCollide(defined(played.find('Player')))
  const save = played.saves.capture()

  const loaded = makeGame()
  expect(loaded.saves.apply(save)).toBe(true)
  const player = defined(loaded.find('Player'))
  expect([player.position.x, player.position.y]).toEqual([40, 2])
  expect([loaded.camera.position.x, loaded.camera.position.y]).toEqual([40, 2])
})
