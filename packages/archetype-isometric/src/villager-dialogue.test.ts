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

import { Game, installArchetype, installDirectionalAnimation, resetRegistries } from '@waica/engine'
import { Dialogue } from '@waica/behaviors'
import { ARCHETYPE } from './manifest'
import { defined } from '../../engine/src/test-support'

// Issue #201: the isometric demo's villager holds a conversation, one line
// per interact press, in its speech bubble.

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

/** The demo as a new project starts it, with the player just south of the villager. */
function nearTheVillager() {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(ARCHETYPE.bundle)
  installDirectionalAnimation(ARCHETYPE.animation)
  const game = new Game({ canvas, bindings: ARCHETYPE.bindings })
  game.registerSceneCatalog({ scenes: { main: ARCHETYPE.scene }, registry: ARCHETYPE.registry })
  expect(game.loadSceneByName('main')).toBe(true)
  const villager = defined(game.find('Villager'), 'the Villager')
  defined(game.find('Player'), 'the Player').position.set(villager.position.x, villager.position.y - 1.2, 0)
  const step = (): void => {
    ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
  }
  step()
  return {
    game,
    dialogue: defined(villager.get(Dialogue), "the villager's Dialogue"),
    /** Presses interact and runs one step: the line it shows is the npcLine stat. */
    interact(): void {
      expect(game.input.injectAction('interact', 'press')).toBe(true)
      step()
    },
  }
}

describe('the isometric demo villager (issue #201)', () => {
  it('says its three lines one press at a time, then the next press closes the bubble', () => {
    const demo = nearTheVillager()
    const lines: unknown[] = []
    for (let press = 0; press < 3; press += 1) {
      demo.interact()
      lines.push(demo.game.stats.get('npcLine'))
    }
    expect(lines).toEqual([
      'The water sparkles, but it blocks the trail.',
      'They say the door in the far corner leads down into a cave.',
      'Mind the orc on your way.',
    ])
    expect(demo.dialogue.talking).toBe(true)
    demo.interact()
    expect(demo.dialogue.finished).toBe(1)
    expect(demo.dialogue.talking).toBe(false)
  })
})
