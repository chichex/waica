// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { authoringDefaults, Game, loadScene, MemorySaveBackend, type SceneJson } from '@waica/engine'
import { resetFakeRendering } from '../../engine/src/test-renderer.js'
import { defined } from '../../engine/src/test-support.js'
import { Collectible } from './collectible.js'
import { COLLECTED_KEY, wasCollected } from './collected-record.js'

// Issue #300 (ADR 0037): a Collectible can stay collected, through a load
// and through entering its scene again, and can autosave when collected.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

const registry = { components: { Collectible } }
const coins = (props: Record<string, unknown>): SceneJson => ({
  waicaScene: 3,
  entities: [
    { name: 'Player' },
    { name: 'Coin-1', components: [{ type: 'Collectible', props: { value: 1, ...props } }] },
    { name: 'Coin-2', components: [{ type: 'Collectible', props: { value: 5, ...props } }] },
  ],
})

function makeGame(props: Record<string, unknown>, backend = new MemorySaveBackend()): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, stats: { points: 0 }, saves: { backend } })
  game.registerSceneCatalog({ scenes: { main: coins(props), cave: { waicaScene: 3, entities: [] } }, registry })
  return game
}

/** The Player touches `name`. */
function collect(game: Game, name: string): void {
  defined(defined(game.find(name)).get(Collectible)).onCollide(defined(game.find('Player')))
}

const coinNames = (game: Game): string[] => game.entities.map((entity) => entity.name).filter((name) => name.startsWith('Coin'))

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetFakeRendering()
})

describe('Collectible params', () => {
  it('lists remember and autosave, both off by default', () => {
    expect(Object.keys(Collectible.params)).toEqual(['value', 'stat', 'heal', 'remember', 'autosave'])
    expect(authoringDefaults(Collectible)).toMatchObject({ remember: false, autosave: false })
  })
})

describe('a Collectible spawned after its scene loaded', () => {
  it('records only a pickup its scene loaded with: a spawned one (loot) never takes out an authored namesake (third review of PR #310)', () => {
    const game = makeGame({ remember: true })
    game.loadSceneByName('main')
    const loot = game.spawn('Coin-1')
    loot.add(Collectible, { remember: true })
    defined(loot.get(Collectible)).onCollide(defined(game.find('Player')))
    expect(game.saves.data[COLLECTED_KEY]).toBeUndefined()
    game.loadSceneByName('main')
    expect(coinNames(game)).toEqual(['Coin-1', 'Coin-2'])
    expect(game.stats.get('points')).toBe(1)
  })
})

describe('a Collectible that stays collected', () => {
  it('records its name under its scene in game.saves.data, and entering the scene again leaves it out', () => {
    const game = makeGame({ remember: true })
    game.loadSceneByName('main')
    collect(game, 'Coin-1')
    expect(game.saves.data[COLLECTED_KEY]).toEqual({ main: ['Coin-1'] })
    game.loadSceneByName('cave')
    game.loadSceneByName('main')
    expect(coinNames(game)).toEqual(['Coin-2'])
    expect(game.stats.get('points')).toBe(1)
  })

  it('comes back, as before, without remember or autosave, and records nothing', () => {
    const game = makeGame({})
    game.loadSceneByName('main')
    collect(game, 'Coin-1')
    game.loadSceneByName('main')
    expect(coinNames(game)).toEqual(['Coin-1', 'Coin-2'])
    expect(game.saves.data).toEqual({})
  })

  it('comes back when a Save from before it was collected loads', () => {
    const game = makeGame({ remember: true })
    game.loadSceneByName('main')
    const before = game.saves.capture()
    collect(game, 'Coin-2')
    expect(game.saves.apply(before)).toBe(true)
    expect(coinNames(game)).toEqual(['Coin-1', 'Coin-2'])
    expect(game.stats.get('points')).toBe(0)
  })

  it('records nothing in a scene loaded without a name', () => {
    const game = makeGame({ remember: true })
    loadScene(game, coins({ remember: true }), registry)
    collect(game, 'Coin-1')
    expect(game.saves.data).toEqual({})
    expect(wasCollected(game, 'Coin-1')).toBe(false)
  })
})

describe('a Collectible that autosaves', () => {
  it('writes the autosave slot once collected, and a new Game loading it starts without that coin', async () => {
    const backend = new MemorySaveBackend()
    const game = makeGame({ autosave: true }, backend)
    game.loadSceneByName('main')
    collect(game, 'Coin-2')
    expect(await game.saves.slots()).toEqual(['auto'])

    const next = makeGame({ autosave: true }, backend)
    expect(await next.saves.load()).toBe(true)
    expect(coinNames(next)).toEqual(['Coin-1'])
    expect(next.stats.get('points')).toBe(5)
    expect(next.saves.data[COLLECTED_KEY]).toEqual({ main: ['Coin-2'] })
  })

  it('ignores whatever else a game wrote under the same key', () => {
    const game = makeGame({ remember: true })
    game.loadSceneByName('main')
    game.saves.data[COLLECTED_KEY] = { main: [3, 'Coin-1'], cave: ['Rock'] }
    expect(wasCollected(game, 'Coin-1')).toBe(true)
    collect(game, 'Coin-2')
    expect(game.saves.data[COLLECTED_KEY]).toEqual({ main: ['Coin-1', 'Coin-2'], cave: ['Rock'] })
    game.saves.data[COLLECTED_KEY] = 'not a record'
    expect(wasCollected(game, 'Coin-1')).toBe(false)
  })
})
