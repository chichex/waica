// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module: the WebGPURenderer is the one thing happy-dom
// cannot host.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Game, installArchetype, installDirectionalAnimation, MemorySaveBackend, resetRegistries } from '@waica/engine'
import { ARCHETYPE } from './manifest'
import { defined } from '../../engine/src/test-support'

// Issue #300 (ADR 0037): the demo's crates autosave and stay collected, and
// its doors autosave once the next room loaded, so a reload starts in that
// room and a collected crate never comes back.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetRegistries()
})

/** A new isometric project's demo, booted as its main.ts boots it: from the autosave, or on "main". */
async function boot(backend: MemorySaveBackend): Promise<Game> {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(ARCHETYPE.bundle)
  installDirectionalAnimation(ARCHETYPE.animation)
  const game = new Game({ canvas, bindings: ARCHETYPE.bindings, stats: { points: 0, health: 3 }, saves: { backend } })
  game.registerSceneCatalog({ scenes: { main: ARCHETYPE.scene, ...ARCHETYPE.extraScenes }, registry: ARCHETYPE.registry })
  if (!(await game.saves.load())) game.loadSceneByName('main')
  return game
}

const frame = (game: Game): void => {
  ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
}

/** The Player steps onto `name`: its Hitbox overlap fires it; a door's swap lands on the next frame. */
function touch(game: Game, name: string): void {
  const { x, y } = defined(game.find(name)).position
  defined(game.find('Player')).position.set(x, y, 0)
  frame(game)
  frame(game)
}

it('starts in the room the player walked into, with the collected crate still gone back in main', async () => {
  const backend = new MemorySaveBackend()
  const first = await boot(backend)
  touch(first, 'Crate-2')
  expect(first.find('Crate-2')).toBeUndefined()
  touch(first, 'Door')
  expect(first.sceneName).toBe('cave')
  expect((await first.saves.read())?.scene).toBe('cave')

  const reloaded = await boot(backend)
  expect(reloaded.sceneName).toBe('cave')
  expect(reloaded.stats.get('points')).toBe(1)
  touch(reloaded, 'Door')
  expect(reloaded.sceneName).toBe('main')
  expect(reloaded.find('Crate-2')).toBeUndefined()
  expect(reloaded.find('Crate-1')).toBeDefined()
})
