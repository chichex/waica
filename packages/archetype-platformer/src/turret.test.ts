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

import { Game, installArchetype, resetRegistries, type Entity } from '@waica/engine'
import { Health } from '@waica/behaviors'
import { ARCHETYPE } from './manifest'
import { defined } from '../../engine/src/test-support'

// Issue #201: the platformer demo's turret fires cannonballs west along the
// far ground while the player is within range, and they hurt.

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

/** The demo as a new project starts it, and a way to run it frame by frame. */
function makeDemo(): { game: Game; player: Entity; seconds: (seconds: number) => void } {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(ARCHETYPE.bundle)
  const game = new Game({ canvas, bindings: ARCHETYPE.bindings, stats: { points: 0 } })
  game.registerSceneCatalog({ scenes: { main: ARCHETYPE.scene }, registry: ARCHETYPE.registry })
  expect(game.loadSceneByName('main')).toBe(true)
  const seconds = (span: number): void => {
    for (let t = 0; t < span - 1e-9; t += DT) (game as unknown as { runFrame(steps: number): void }).runFrame(1)
  }
  return { game, player: defined(game.find('Player'), 'the Player'), seconds }
}

const cannonballs = (game: Game): Entity[] => game.entities.filter((entity) => entity.name.startsWith('Turret-shot-'))

describe('the platformer demo turret (issue #201)', () => {
  it('holds fire while the player is far away', () => {
    const { game, seconds } = makeDemo()
    seconds(3)
    expect(cannonballs(game)).toEqual([])
  })

  it('fires west along the ground at a player within range, and the cannonball hurts', () => {
    const { game, player, seconds } = makeDemo()
    player.position.set(20.5, -3.5, 0)
    seconds(DT)
    const [shot] = cannonballs(game)
    expect(defined(shot).position.x).toBeLessThan(23 - 0.5)
    expect(defined(shot).position.y).toBe(-3.5)
    seconds(1.5)
    expect(player.get(Health)?.current).toBe(2)
  })
})
