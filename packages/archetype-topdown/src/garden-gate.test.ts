// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module: the WebGPURenderer is the one thing happy-dom
// cannot host.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Game, installArchetype, installDirectionalAnimation, resetRegistries, type Entity } from '@waica/engine'
import { Health } from '@waica/behaviors'
import { ARCHETYPE } from './manifest'
import { defined } from '../../engine/src/test-support'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

const DT = 1 / 60

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetRegistries()
})

/** The demo as a new project starts it: the archetype's scene, prefabs, registry and the template's stats. */
function makeDemo() {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(ARCHETYPE.bundle)
  installDirectionalAnimation(ARCHETYPE.animation)
  const game = new Game({ canvas, bindings: ARCHETYPE.bindings, stats: { points: 0, keys: 0 } })
  game.registerSceneCatalog({ scenes: { main: ARCHETYPE.scene }, registry: ARCHETYPE.registry })
  expect(game.loadSceneByName('main')).toBe(true)
  const player: Entity = defined(game.find('Player'), 'the Player')
  const demo = {
    game,
    player,
    frames(seconds: number) {
      for (let t = 0; t < seconds - 1e-9; t += DT) {
        ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
      }
    },
    walk(action: string, seconds: number) {
      expect(game.input.injectAction(action, 'hold')).toBe(true)
      demo.frames(seconds)
      expect(game.input.injectAction(action, 'release')).toBe(true)
      demo.frames(0.2)
    },
    interact() {
      expect(game.input.injectAction('interact', 'press')).toBe(true)
      demo.frames(DT)
    },
    /** Puts the player at (x, y), as a cut in a walkthrough. */
    teleport(x: number, y: number) {
      player.position.set(x, y, 0)
      demo.frames(DT)
    },
  }
  return demo
}

describe('the topdown demo garden (issue #201)', () => {
  it('keeps the gate shut without the key: the player cannot walk into the pen', () => {
    const demo = makeDemo()
    demo.teleport(7, -1.5)
    demo.walk('down', 1.5)
    expect(defined(demo.game.find('Gate')).alive).toBe(true)
    expect(demo.player.position.y).toBeGreaterThan(-3)

    demo.interact()
    expect(defined(demo.game.find('Gate')).alive).toBe(true)
  })

  it('takes the key by the pond, opens the gate with it, and heals on a potion inside', () => {
    const demo = makeDemo()
    const health = defined(demo.player.get(Health))
    health.current = 1

    demo.teleport(-6, -4)
    demo.walk('down', 0.5)
    expect(demo.game.find('Key')).toBeUndefined()
    expect(demo.game.stats.get('keys')).toBe(1)

    demo.teleport(7, -1.5)
    demo.walk('down', 1)
    demo.interact()
    expect(demo.game.find('Gate')).toBeUndefined()
    expect(demo.game.stats.get('keys')).toBe(0)

    demo.teleport(6.5, -3)
    demo.walk('down', 0.6)
    expect(demo.player.position.y).toBeLessThan(-3.5)
    expect(demo.game.find('Potion-5')).toBeUndefined()
    expect(health.current).toBe(2)
  })
})
