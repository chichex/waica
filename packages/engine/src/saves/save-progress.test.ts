// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from '../component.js'
import { Game } from '../game.js'
import { loadScene, type SceneJson } from '../scene.js'
import { resetFakeRendering } from '../test-renderer.js'
import { MemorySaveBackend } from './save-backend.js'
import type { SaveFile } from './save-file.js'

// Issue #300 (ADR 0037): a Save's progress is in place before its scene loads,
// so a component's onReady sees it, as when the scene is entered during play.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

/** Reads the progress when it gets ready, and publishes its own stat then, as Health does. */
class Meter extends Component {
  static override componentName = 'Meter'
  static seen: Array<{ coins: unknown; visited: unknown }> = []
  override onReady(): void {
    Meter.seen.push({ coins: this.game.stats.get('coins'), visited: this.game.saves.data['visited'] ?? null })
    this.game.stats.set('lives', 3)
  }
}

const SCENES: Record<string, SceneJson> = {
  main: { waicaScene: 3, entities: [] },
  hall: { waicaScene: 3, entities: [{ name: 'Meter', components: [{ type: 'Meter' }] }] },
}

function makeGame(): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, stats: { coins: 0, lives: 3 }, saves: { backend: new MemorySaveBackend() } })
  game.registerSceneCatalog({ scenes: SCENES, registry: { components: { Meter } } })
  return game
}

const runFrame = (game: Game): void => {
  ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
}

/** A Save of `scene` with 7 coins, 1 life and the hall visited. */
const saveOf = (game: Game, scene: string): SaveFile => ({
  ...game.saves.capture(),
  scene,
  stats: { coins: 7, lives: 1 },
  data: { visited: ['hall'] },
})

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Meter.seen = []
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetFakeRendering()
})

describe('a scene loaded from a Save starts with its progress', () => {
  it('lets each component’s onReady read the saved stats and data', () => {
    const game = makeGame()
    game.loadSceneByName('main')
    expect(game.saves.apply(saveOf(game, 'hall'))).toBe(true)
    expect(Meter.seen).toEqual([{ coins: 7, visited: ['hall'] }])
    expect(game.saves.data).toEqual({ visited: ['hall'] })
  })

  it('keeps what an onReady writes over the Save, as a Health publishing its full health does', () => {
    const game = makeGame()
    game.loadSceneByName('main')
    game.saves.apply(saveOf(game, 'hall'))
    expect(Object.fromEntries(game.stats.entries())).toEqual({ coins: 7, lives: 3 })
  })

  it('puts the progress in at once during a Simulation Step, and swaps the scene at the next frame', () => {
    const game = makeGame()
    game.loadSceneByName('main')
    const off = game.onUpdate(() => {
      off()
      expect(game.saves.apply(saveOf(game, 'hall'))).toBe(true)
      expect(game.stats.get('coins')).toBe(7)
    })
    runFrame(game)
    expect(Meter.seen).toEqual([])
    runFrame(game)
    expect(game.sceneName).toBe('hall')
    expect(Meter.seen).toEqual([{ coins: 7, visited: ['hall'] }])
  })
})

describe('a Save whose scene does not load puts the progress back', () => {
  it('when the Game does not know its scene', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    game.loadSceneByName('main')
    game.stats.set('coins', 2)
    game.saves.data = { visited: [] }
    expect(game.saves.apply(saveOf(game, 'removed'))).toBe(false)
    expect(Object.fromEntries(game.stats.entries())).toEqual({ coins: 2, lives: 3 })
    expect(game.saves.data).toEqual({ visited: [] })
  })

  it('when another scene swap already won this frame', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    game.loadSceneByName('main')
    game.stats.set('coins', 2)
    const off = game.onUpdate(() => {
      off()
      game.loadSceneByName('main')
      expect(game.saves.apply(saveOf(game, 'hall'))).toBe(false)
    })
    runFrame(game)
    runFrame(game)
    expect(game.sceneName).toBe('main')
    expect(game.stats.get('coins')).toBe(2)
    expect(game.saves.data).toEqual({})
    expect(warn).toHaveBeenCalledWith('[waica] a scene swap is already queued this frame; ignoring "hall"')
  })
})

describe("game.events 'sceneLoaded', which a load waits for", () => {
  it('fires with the scene’s name once every entity of a scene loaded by name is ready, deferred or not', () => {
    const game = makeGame()
    const heard: Array<{ name: unknown; ready: number }> = []
    game.events.on('sceneLoaded', (name) => heard.push({ name, ready: Meter.seen.length }))
    game.loadSceneByName('hall')
    expect(heard).toEqual([{ name: 'hall', ready: 1 }])
    const off = game.onUpdate(() => {
      off()
      game.loadSceneByName('main')
    })
    runFrame(game)
    expect(heard).toEqual([{ name: 'hall', ready: 1 }])
    runFrame(game)
    expect(heard).toEqual([{ name: 'hall', ready: 1 }, { name: 'main', ready: 1 }])
  })

  it('does not fire for a scene loaded without a name', () => {
    const game = makeGame()
    const heard: unknown[] = []
    game.events.on('sceneLoaded', (name) => heard.push(name))
    loadScene(game, SCENES['hall'] ?? { waicaScene: 3, entities: [] }, { components: { Meter } })
    expect(heard).toEqual([])
  })
})

describe('load() never rejects (review of PR #310)', () => {
  it('answers false with a warning when putting the Save back throws, so a boot falls back to its first scene', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    game.loadSceneByName('main')
    game.stats.set('coins', 7)
    await game.saves.save()
    game.stats.set('coins', 0)
    game.stats.onChange('coins', () => {
      throw new Error('a HUD bug')
    })
    await expect(game.saves.load()).resolves.toBe(false)
    expect(warn).toHaveBeenCalledWith('[waica] saves: could not load "auto": a HUD bug')
  })

  it('leaves nothing waiting for the scene when its load throws', () => {
    const game = makeGame()
    game.loadSceneByName('main')
    const save = saveOf(game, 'hall')
    const placed = vi.spyOn(game, 'placeSceneCamera')
    vi.spyOn(game, 'loadSceneByName').mockImplementationOnce(() => {
      throw new Error('a broken scene')
    })
    expect(() => game.saves.apply(save)).toThrow('a broken scene')
    game.loadSceneByName('hall')
    expect(placed).not.toHaveBeenCalled()
  })
})
