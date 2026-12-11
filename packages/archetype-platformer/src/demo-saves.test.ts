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

import { Game, installArchetype, MemorySaveBackend, resetRegistries } from '@waica/engine'
import { ARCHETYPE } from './manifest'
import { defined } from '../../engine/src/test-support'

// Issue #300 (ADR 0037): the demo's coins autosave and stay collected, so a
// reload keeps the points and leaves the collected coins out.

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

/** A new platformer project's demo, booted as its main.ts boots it: from the autosave, or on "main". */
async function boot(backend: MemorySaveBackend): Promise<Game> {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(ARCHETYPE.bundle)
  const game = new Game({ canvas, bindings: ARCHETYPE.bindings, stats: { points: 0 }, saves: { backend } })
  game.registerSceneCatalog({ scenes: { main: ARCHETYPE.scene }, registry: ARCHETYPE.registry })
  if (!(await game.saves.load())) game.loadSceneByName('main')
  return game
}

/** The Player steps onto `name`: its Hitbox overlap collects it. */
function touch(game: Game, name: string): void {
  const { x, y } = defined(game.find(name)).position
  defined(game.find('Player')).position.set(x, y, 0)
  ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
}

it('keeps a collected coin out and its points after a reload', async () => {
  const backend = new MemorySaveBackend()
  const first = await boot(backend)
  touch(first, 'Coin-3')
  expect(first.find('Coin-3')).toBeUndefined()
  expect(first.stats.get('points')).toBe(1)
  expect(await first.saves.slots()).toEqual(['auto'])

  const reloaded = await boot(backend)
  expect(reloaded.sceneName).toBe('main')
  expect(reloaded.find('Coin-3')).toBeUndefined()
  expect(reloaded.find('Coin-1')).toBeDefined()
  expect(reloaded.stats.get('points')).toBe(1)
})
