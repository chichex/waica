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
import { Patrol, Spawner } from '@waica/behaviors'
import { ARCHETYPE } from './manifest'
import { defined } from '../../engine/src/test-support'

// Issue #201: the top-down demo's slime pool lets blobs out while the
// player is near, up to three at once.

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

/** The demo as a new project starts it, with a way to run it for some seconds. */
function makeDemo() {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(ARCHETYPE.bundle)
  installDirectionalAnimation(ARCHETYPE.animation)
  const game = new Game({ canvas, bindings: ARCHETYPE.bindings })
  game.registerSceneCatalog({ scenes: { main: ARCHETYPE.scene }, registry: ARCHETYPE.registry })
  expect(game.loadSceneByName('main')).toBe(true)
  const player: Entity = defined(game.find('Player'), 'the Player')
  return {
    game,
    player,
    frames(seconds: number) {
      for (let t = 0; t < seconds - 1e-9; t += DT) {
        ;(game as unknown as { runFrame(steps: number): void }).runFrame(1)
      }
    },
    blobs: () => game.entities.filter((entity) => entity.name.startsWith('BlobPool-')),
  }
}

describe('the topdown demo slime pool (issue #201)', () => {
  it('stays quiet while the player is far, as the scene starts', () => {
    const demo = makeDemo()
    demo.frames(6)
    expect(demo.blobs()).toEqual([])
  })

  it('lets a patrolling blob out in front of it once the player comes near, then one every 4 s up to three', () => {
    const demo = makeDemo()
    const pool = defined(demo.game.find('BlobPool'), 'the pool')
    demo.player.position.set(pool.position.x, pool.position.y - 4, 0)
    demo.frames(DT)
    const first = defined(demo.blobs()[0], 'the first blob')
    expect([first.position.x, first.position.y]).toEqual([pool.position.x, pool.position.y - 1.2])
    expect(first.get(Patrol)).toBeDefined()

    demo.frames(4)
    expect(demo.blobs()).toHaveLength(2)
    demo.frames(10)
    expect(demo.blobs().map((blob) => blob.name)).toEqual(['BlobPool-1', 'BlobPool-2', 'BlobPool-3'])
    expect(defined(pool.get(Spawner)).spawned).toBe(3)
  })
})
