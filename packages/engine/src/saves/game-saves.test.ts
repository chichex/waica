// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import {
  AUTOSAVE_SLOT,
  Component,
  Game,
  MemorySaveBackend,
  SAVE_FORMAT,
  type GameOptions,
  type SaveFile,
  type SaveValue,
  type SceneJson,
} from '../index.js'
import { resetFakeRendering } from '../test-renderer.js'
import { defined } from '../test-support.js'

// Issue #300: game.saves captures the Game, writes it to a Save Slot and puts it back (ADR 0037).

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

/** A lever that keeps whether it was pulled, and records the order restores reach it. */
class Lever extends Component {
  static override componentName = 'Lever'
  static restored: string[] = []
  pulled = false
  override saveState(): SaveValue | undefined {
    return this.pulled ? { pulled: true } : undefined
  }
  override restoreState(state: SaveValue): void {
    if (typeof state === 'object' && state !== null && !Array.isArray(state)) this.pulled = state['pulled'] === true
    // Every entity of the scene is ready by now: a restore may reach a sibling.
    Lever.restored.push(`${this.entity.name}:${this.game.entities.length}`)
  }
}

/** Keeps nothing: it has no saveState. */
class Torch extends Component {
  static override componentName = 'Torch'
  lit = true
}

const registry = { components: { Lever, Torch } }
const scene = (...names: string[]): SceneJson => ({
  waicaScene: 3,
  entities: names.map((name) => ({ name, components: [{ type: 'Lever' }, { type: 'Torch' }] })),
})
const SCENES: Record<string, SceneJson> = { main: scene('Gate', 'Bridge'), cave: scene('Door') }

function makeGame(extra: Partial<GameOptions> = {}): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, stats: { coins: 0, lives: 3 }, saves: { backend: new MemorySaveBackend() }, ...extra })
  game.registerSceneCatalog({ scenes: SCENES, registry })
  return game
}

const lever = (game: Game, name: string): Lever => defined(defined(game.find(name)).get(Lever))
const runFrame = (game: Game): void => {
  ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Lever.restored = []
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetFakeRendering()
})

describe('capture (CA: what a Save holds)', () => {
  it('holds the live scene, every stat, the game’s data and each component that keeps state', () => {
    const game = makeGame()
    game.loadSceneByName('main')
    game.stats.set('coins', 7)
    game.stats.set('door', true)
    game.saves.data = { opened: ['north'], quest: { step: 2 } }
    lever(game, 'Bridge').pulled = true

    const save = game.saves.capture()

    expect(save).toEqual({
      waicaSave: SAVE_FORMAT,
      version: 1,
      savedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as unknown,
      scene: 'main',
      stats: { coins: 7, lives: 3, door: true },
      data: { opened: ['north'], quest: { step: 2 } },
      // Gate's Lever kept nothing this time and Torch never keeps anything: neither is saved.
      entities: [{ path: ['Bridge'], components: { Lever: { pulled: true } } }],
    })
  })

  it('is a copy: changing the game afterwards never changes a captured save', () => {
    const game = makeGame()
    game.saves.data = { opened: ['north'] }
    const save = game.saves.capture()
    ;(game.saves.data['opened'] as string[]).push('south')
    expect(save.data).toEqual({ opened: ['north'] })
  })

})

describe('capture: what it leaves out', () => {
  it('reports a component whose saveState throws or is not JSON, and saves the rest', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    game.loadSceneByName('main')
    lever(game, 'Gate').saveState = () => {
      throw new Error('broken')
    }
    lever(game, 'Bridge').saveState = () => (() => 1) as unknown as SaveValue
    expect(game.saves.capture().entities).toEqual([])
    expect(error).toHaveBeenCalledWith('[waica] saves: "Lever" on "Gate" failed to save its state: broken')
    expect(warn).toHaveBeenCalledWith('[waica] saves: "Lever" on "Bridge" returned state that is not JSON; it is not saved')
  })

  it('saves only the first of two entities that share a name, and says so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    game.registerSceneCatalog({ scenes: { twins: scene('Twin', 'Twin') }, registry })
    game.loadSceneByName('twins')
    for (const entity of game.entities) defined(entity.get(Lever)).pulled = true
    expect(game.saves.capture().entities).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith('[waica] saves: two entities named "Twin" keep state; only the first is saved')
  })
})

describe('save and load (CA: a Save survives the Game)', () => {
  it('puts a Save back into a new Game over the same slots: scene, stats, data and component state', async () => {
    const backend = new MemorySaveBackend()
    const first = makeGame({ saves: { backend } })
    first.loadSceneByName('cave')
    first.stats.set('coins', 4)
    first.saves.data = { opened: ['north'] }
    lever(first, 'Door').pulled = true
    expect(await first.saves.save()).toBe(true)
    first.dispose()

    const second = makeGame({ saves: { backend } })
    second.loadSceneByName('main')
    expect(await second.saves.load()).toBe(true)

    expect(second.sceneName).toBe('cave')
    expect(second.stats.get('coins')).toBe(4)
    expect(second.saves.data).toEqual({ opened: ['north'] })
    expect(lever(second, 'Door').pulled).toBe(true)
    expect(Lever.restored).toEqual(['Door:1'])
  })

  it('reloads the scene fresh and resets every stat to its declared value before setting the saved ones', async () => {
    const game = makeGame()
    game.loadSceneByName('main')
    lever(game, 'Gate').pulled = true
    await game.saves.save('start')
    // Since the save: a stat the save does not know, a stat changed, a lever pulled.
    game.stats.set('keys', 2)
    game.stats.set('lives', 1)
    lever(game, 'Bridge').pulled = true

    expect(await game.saves.load('start')).toBe(true)

    expect(Object.fromEntries(game.stats.entries())).toEqual({ coins: 0, lives: 3 })
    expect(lever(game, 'Gate').pulled).toBe(true)
    expect(lever(game, 'Bridge').pulled).toBe(false)
    expect(Lever.restored).toEqual(['Gate:2'])
  })

})

describe('save slots', () => {
  it('autosaves to the autosave slot, which load() reads by default', async () => {
    const backend = new MemorySaveBackend()
    const game = makeGame({ saves: { backend } })
    game.loadSceneByName('main')
    game.saves.autosave()
    expect(await game.saves.slots()).toEqual([AUTOSAVE_SLOT])
    expect(await game.saves.load()).toBe(true)
  })

  it('writes and reads one operation at a time, in call order: a load right after a save reads it', async () => {
    const game = makeGame()
    game.loadSceneByName('main')
    game.stats.set('coins', 1)
    const saved = game.saves.save('quick')
    game.stats.set('coins', 9)
    const loaded = game.saves.load('quick')
    expect(await Promise.all([saved, loaded])).toEqual([true, true])
    expect(game.stats.get('coins')).toBe(1)
  })

  it('lists and deletes slots', async () => {
    const game = makeGame()
    await game.saves.save('slot-2')
    await game.saves.save('slot-1')
    expect(await game.saves.slots()).toEqual(['slot-1', 'slot-2'])
    expect(await game.saves.delete('slot-2')).toBe(true)
    expect(await game.saves.slots()).toEqual(['slot-1'])
    expect(await game.saves.read('slot-2')).toBeNull()
  })
})

describe('what a load refuses (CA: an unusable save changes nothing)', () => {
  it('answers false for an empty slot', async () => {
    const game = makeGame()
    expect(await game.saves.load()).toBe(false)
  })

  it('answers false, leaving the live scene, for a save of a scene the game no longer has', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    game.loadSceneByName('main')
    game.stats.set('coins', 2)
    const gone: SaveFile = { ...game.saves.capture(), scene: 'removed', stats: { coins: 50 } }
    expect(game.saves.apply(gone)).toBe(false)
    expect(game.sceneName).toBe('main')
    expect(game.stats.get('coins')).toBe(2)
    expect(warn).toHaveBeenCalledWith('[waica] unknown scene: "removed"')
  })

  it('answers false, with the reason, for a save from a newer version of the game', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const backend = new MemorySaveBackend()
    const newer = makeGame({ saves: { backend, version: 2 } })
    newer.loadSceneByName('main')
    await newer.saves.save()
    const older = makeGame({ saves: { backend, version: 1 } })
    expect(await older.saves.load()).toBe(false)
    expect(warn).toHaveBeenCalledWith(
      '[waica] saves: the save in "auto" cannot be loaded: it was written by a newer version of the game (save version 2; this build reads up to 1)',
    )
  })

})

describe('versions, slot names and failures', () => {
  it('migrates an older save on load', async () => {
    const backend = new MemorySaveBackend()
    const v1 = makeGame({ saves: { backend } })
    v1.loadSceneByName('main')
    v1.stats.set('coins', 3)
    await v1.saves.save()
    const v2 = makeGame({
      saves: { backend, version: 2, migrations: { 1: (save) => ({ ...save, scene: 'cave', data: { migrated: true } }) } },
    })
    expect(await v2.saves.load()).toBe(true)
    expect(v2.sceneName).toBe('cave')
    expect(v2.saves.data).toEqual({ migrated: true })
    expect(v2.stats.get('coins')).toBe(3)
  })

  it('warns and answers false for a slot name that is not one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    expect(await game.saves.save('../escape')).toBe(false)
    expect(await game.saves.load('Auto')).toBe(false)
    expect(warn).toHaveBeenCalledWith('[waica] saves: "../escape" is not a save slot (1 to 64 lowercase letters, digits, - and _)')
  })

  it('turns a backend failure into a warning and false, never a rejection', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const backend = new MemorySaveBackend()
    vi.spyOn(backend, 'write').mockRejectedValue(new Error('disk full'))
    const game = makeGame({ saves: { backend } })
    expect(await game.saves.save()).toBe(false)
    expect(warn).toHaveBeenCalledWith('[waica] saves: could not save to "auto": disk full')
    // The queue carries on after a failure.
    expect(await game.saves.slots()).toEqual([])
  })

  it('refuses a save version that is not a whole number from 1', () => {
    expect(() => makeGame({ saves: { version: 0 } })).toThrow('saves: version must be a whole number from 1; got 0')
  })
})

describe('apply during a Simulation Step', () => {
  it('swaps the scene at the next frame, like loadSceneByName, and restores the components then', () => {
    const game = makeGame()
    game.loadSceneByName('cave')
    lever(game, 'Door').pulled = true
    const save = game.saves.capture()
    game.loadSceneByName('main')
    const off = game.onUpdate(() => {
      off()
      expect(game.saves.apply(save)).toBe(true)
      // Still the outgoing scene for the rest of this step.
      expect(game.sceneName).toBe('main')
    })
    runFrame(game)
    expect(game.sceneName).toBe('main')
    runFrame(game)
    expect(game.sceneName).toBe('cave')
    expect(lever(game, 'Door').pulled).toBe(true)
  })
})

describe('what save() never writes (second review of PR #310)', () => {
  it('a Save a load would refuse: a stat JSON writes as null (NaN, Infinity) answers false and keeps the slot’s Save', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = makeGame()
    game.loadSceneByName('main')
    game.stats.set('coins', 4)
    expect(await game.saves.save()).toBe(true)
    for (const broken of [Number.NaN, Number.POSITIVE_INFINITY]) {
      game.stats.set('coins', broken)
      expect(await game.saves.save()).toBe(false)
      game.saves.autosave()
    }
    expect((await game.saves.read())?.stats).toEqual({ coins: 4, lives: 3 })
    expect(warn).toHaveBeenCalledWith('[waica] saves: could not save to "auto": its stats are not numbers, strings or booleans')
  })
})
