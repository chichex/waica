// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The engine's own copy of three, by path: this package does not depend on three.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Game, MemorySaveBackend, type SceneJson } from '@waica/engine'
import { resetFakeRendering } from '../../engine/src/test-renderer.js'
import { defined } from '../../engine/src/test-support.js'
import { SceneTransition } from './scene-transition.js'

// Issue #300 (ADR 0037): a door with autosave saves once its destination
// loaded, so a load starts in the room the player walked into.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

const doorTo = (props: Record<string, unknown>): SceneJson => ({
  waicaScene: 3,
  entities: [{ name: 'Door', components: [{ type: 'SceneTransition', props: { scene: 'cave', ...props } }] }, { name: 'Player' }],
})

function makeGame(door: Record<string, unknown>, backend = new MemorySaveBackend()): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, saves: { backend } })
  const cave: SceneJson = { waicaScene: 3, entities: [{ name: 'Torch' }] }
  game.registerSceneCatalog({ scenes: { main: doorTo(door), cave }, registry: { components: { SceneTransition } } })
  game.loadSceneByName('main')
  return game
}

/** One render frame running `steps` Simulation Steps. */
const frame = (game: Game, steps = 1): void => {
  ;(game as unknown as { runFrame(steps: number): void }).runFrame(steps)
}

/** The Player walks into the door during a Simulation Step, as a real overlap does. */
function walkThrough(game: Game): void {
  const off = game.onUpdate(() => {
    off()
    defined(defined(game.find('Door')).get(SceneTransition)).onCollide(defined(game.find('Player')))
  })
  frame(game)
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetFakeRendering()
})

describe('a SceneTransition that autosaves on arrival', () => {
  it('saves the destination once it loaded, and a new Game loading it starts there', async () => {
    const backend = new MemorySaveBackend()
    const game = makeGame({ autosave: true }, backend)
    walkThrough(game)
    expect(await game.saves.slots()).toEqual([])
    frame(game)
    expect(game.sceneName).toBe('cave')
    expect((await game.saves.read())?.scene).toBe('cave')

    const next = makeGame({ autosave: true }, backend)
    expect(await next.saves.load()).toBe(true)
    expect(next.sceneName).toBe('cave')
  })

  it('saves after a fade too, once the destination loaded', async () => {
    const game = makeGame({ autosave: true, fadeSeconds: 0.25 })
    walkThrough(game)
    frame(game, 16)
    expect(game.sceneName).toBe('cave')
    expect((await game.saves.read())?.scene).toBe('cave')
  })

  it('saves nothing without autosave', async () => {
    const game = makeGame({})
    walkThrough(game)
    frame(game)
    expect(game.sceneName).toBe('cave')
    expect(await game.saves.slots()).toEqual([])
  })
})
