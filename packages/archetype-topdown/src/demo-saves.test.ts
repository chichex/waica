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
import TEMPLATE_STATS from '../../editor/template/src/stats.json'

// Issue #300 (ADR 0037): the demo's potions autosave and stay collected, so a
// reload keeps the points and leaves the collected potions out. The key and
// the gate (issue #201) keep up: a reload neither gives a taken key back nor
// closes an opened gate.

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

/** A new top-down project's demo, booted as its main.ts boots it: from the autosave, or on "main". */
async function boot(backend: MemorySaveBackend): Promise<Game> {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(ARCHETYPE.bundle)
  installDirectionalAnimation(ARCHETYPE.animation)
  const game = new Game({ canvas, bindings: ARCHETYPE.bindings, stats: TEMPLATE_STATS.stats, saves: { backend } })
  game.registerSceneCatalog({ scenes: { main: ARCHETYPE.scene }, registry: ARCHETYPE.registry })
  if (!(await game.saves.load())) game.loadSceneByName('main')
  return game
}

const frames = (game: Game, count: number): void => {
  for (let frame = 0; frame < count; frame += 1) (game as unknown as { runFrame(steps: number): void }).runFrame(1)
}

/** The Player steps onto `name`: its Hitbox overlap collects it. */
function touch(game: Game, name: string): void {
  const { x, y } = defined(game.find(name)).position
  defined(game.find('Player')).position.set(x, y, 0)
  frames(game, 1)
}

/** The Player stands by the gate, facing it, and presses interact: the key opens it. */
function openGate(game: Game): void {
  defined(game.find('Player')).position.set(7, -2.4, 0)
  expect(game.input.injectAction('down', 'hold')).toBe(true)
  frames(game, 10)
  expect(game.input.injectAction('down', 'release')).toBe(true)
  expect(game.input.injectAction('interact', 'press')).toBe(true)
  frames(game, 1)
}

it('keeps a collected potion out and its points after a reload', async () => {
  const backend = new MemorySaveBackend()
  const first = await boot(backend)
  touch(first, 'Potion-2')
  expect(first.find('Potion-2')).toBeUndefined()
  expect(first.stats.get('points')).toBe(1)
  expect(await first.saves.slots()).toEqual(['auto'])

  const reloaded = await boot(backend)
  expect(reloaded.sceneName).toBe('main')
  expect(reloaded.find('Potion-2')).toBeUndefined()
  expect(reloaded.find('Potion-1')).toBeDefined()
  expect(reloaded.stats.get('points')).toBe(1)
})

it('counts a taken key once and leaves it out after a reload', async () => {
  const backend = new MemorySaveBackend()
  const first = await boot(backend)
  touch(first, 'Key')
  touch(first, 'Potion-2')
  expect(first.stats.get('keys')).toBe(1)
  // Autosaves do not wait: a read queues behind their writes.
  await first.saves.read()

  const reloaded = await boot(backend)
  expect(reloaded.find('Key')).toBeUndefined()
  expect(reloaded.stats.get('keys')).toBe(1)
})

it('keeps an opened gate open after a reload', async () => {
  const backend = new MemorySaveBackend()
  const first = await boot(backend)
  touch(first, 'Key')
  openGate(first)
  expect(first.find('Gate')).toBeUndefined()
  touch(first, 'Potion-2')
  await first.saves.read()

  const reloaded = await boot(backend)
  frames(reloaded, 1)
  expect(reloaded.find('Gate')).toBeUndefined()
  expect([reloaded.find('Key'), reloaded.stats.get('keys')]).toEqual([undefined, 0])
})
