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
import { drawnAt, play, Runner, tightCamera, type Shot } from '../test-step-interpolation.js'
import { defined } from '../test-support.js'
import type { SaveFile, SaveValue } from './save-file.js'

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

function makeGame(backend = new MemorySaveBackend()): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, stats: { coins: 0, lives: 3 }, saves: { backend } })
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

/** Keeps where its entity stands on x. */
class Standpoint extends Component {
  static override componentName = 'Standpoint'
  override saveState(): SaveValue {
    return this.entity.position.x
  }
  override restoreState(state: SaveValue): void {
    this.entity.position.x = Number(state)
  }
}

const FIELD: SceneJson = {
  waicaScene: 3,
  camera: tightCamera(),
  entities: [{ name: 'Hero', components: [{ type: 'Runner', props: { dx: 0.6 } }, { type: 'Standpoint' }] }],
}

it.each([null, 'field'])('draws a Save put back during a step where it stands, with no frame in between (scene: %s, issue #411)', async (scene) => {
  const show = await play(FIELD, { Standpoint })
  const { game } = show
  game.registerSceneCatalog({ scenes: { field: FIELD }, registry: { components: { Runner, Standpoint } } })
  show.frames(31)
  const save: SaveFile = { ...game.saves.capture(), scene, entities: [{ path: ['Hero'], components: { Standpoint: 100 } }] }
  const off = game.onUpdate(() => {
    off()
    expect(game.saves.apply(save)).toBe(true)
  })

  const shots = show.frames(12)

  // It runs 0.6 units per step: about 8 before the load, and on from 100 after it.
  const isBetween = (x: number): boolean => x > 10 && x < 100
  const cameraX = (shot: Shot): number => shot.camera.x
  const heroX = (shot: Shot): number => drawnAt('Hero')(shot).x
  for (const xOf of [heroX, cameraX]) {
    expect(shots.map(xOf).filter(isBetween)).toEqual([])
    expect(xOf(defined(shots.at(-1)))).toBeGreaterThan(100)
  }
  game.dispose()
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

describe('a load that throws changes no progress (second review of PR #310)', () => {
  /** A game in `main` with 3 coins, 2 lives and its own data, whose auto slot holds 7 coins, 1 life and the hall. */
  async function playing(): Promise<Game> {
    const backend = new MemorySaveBackend()
    const game = makeGame(backend)
    game.loadSceneByName('main')
    await backend.write('auto', JSON.stringify(saveOf(game, 'hall')))
    game.stats.set('coins', 3)
    game.stats.set('lives', 2)
    game.saves.data = { mine: true }
    return game
  }
  const progress = (game: Game): unknown => ({ stats: Object.fromEntries(game.stats.entries()), data: game.saves.data })

  it('puts every stat and data back when a stat listener throws, though it throws again on the way back', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await playing()
    game.stats.onChange('lives', () => {
      throw new Error('a HUD bug')
    })
    await expect(game.saves.load()).resolves.toBe(false)
    expect(progress(game)).toEqual({ stats: { coins: 3, lives: 2 }, data: { mine: true } })
    expect(game.sceneName).toBe('main')
  })

  it('puts the progress back when the scene load throws, so a boot starts its first scene fresh', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = await playing()
    vi.spyOn(game, 'loadSceneByName').mockImplementationOnce(() => {
      throw new Error('a broken scene')
    })
    await expect(game.saves.load()).resolves.toBe(false)
    expect(progress(game)).toEqual({ stats: { coins: 3, lives: 2 }, data: { mine: true } })
  })
})

describe('a Save with no scene (second review of PR #310)', () => {
  /** A backend whose auto slot holds 7 coins captured in a scene loaded without a name. */
  async function nameless(): Promise<MemorySaveBackend> {
    const played = makeGame()
    loadScene(played, SCENES['main'] ?? { waicaScene: 3, entities: [] }, { components: { Meter } })
    played.stats.set('coins', 7)
    const backend = new MemorySaveBackend()
    await backend.write('auto', JSON.stringify(played.saves.capture()))
    return backend
  }

  it('is not one load() resumes with no scene live: it answers false and changes nothing, so a boot starts its first scene', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const booted = makeGame(await nameless())
    await expect(booted.saves.load()).resolves.toBe(false)
    expect(booted.stats.get('coins')).toBe(0)
    expect(warn).toHaveBeenCalledWith('[waica] saves: the save in "auto" has no scene, and none is live to put it on')
  })

  it('goes onto the live scene, even one loaded without a name, through load() and apply()', async () => {
    const game = makeGame(await nameless())
    loadScene(game, SCENES['hall'] ?? { waicaScene: 3, entities: [] }, { components: { Meter } })
    await expect(game.saves.load()).resolves.toBe(true)
    expect([game.sceneName, game.stats.get('coins'), game.find('Meter') !== undefined]).toEqual([null, 7, true])

    game.loadSceneByName('main')
    expect(game.saves.apply({ ...saveOf(game, 'hall'), scene: null, stats: { coins: 2 } })).toBe(true)
    expect([game.sceneName, game.stats.get('coins')]).toEqual(['main', 2])
  })
})
