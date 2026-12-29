// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { Component, ComponentClass } from './component.js'
import { DynamicBody } from './components/dynamic-body.js'
import type { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { nearSolids } from './scene-solids.js'
import { resolveSolidAxis } from './solid-axis.js'
import { derivedSolid, ListedSolids, sameMove, spawnAt, spawnSolid } from './test-solid-index.js'
import { makeGame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'

// Issue #397: a mover far from every Solid costs about the same with 10 Solids
// as with 500. Counted, not timed: `pnpm bench` times it (`solid-movers`).

useSpriteBatchTestEnvironment()

const COUNTS = [10, 500]

/** `count` places at least `gap` from the origin and from each other. */
function farPlaces(count: number, gap: number): [number, number][] {
  return Array.from({ length: count }, (_, index) => [gap * (2 + (index % 25)), gap * (2 + Math.floor(index / 25))])
}

const farWalls = (game: Game, count: number, size = 1): Entity[] =>
  farPlaces(count, size * 10).map((at) => spawnSolid(game, at, { width: size, height: size }).entity)

/** Counts every `get` on the walls and every read of their `components` or `position` from now on. */
function countTouches(walls: readonly Entity[]): () => number {
  let touches = 0
  for (const wall of walls) {
    const { components, position } = wall
    const find = (Class: ComponentClass): Component | undefined => components.find((component) => component instanceof Class)
    Object.defineProperties(wall, {
      components: { get: () => (touches++, components) },
      position: { get: () => (touches++, position) },
      get: { value: (Class: ComponentClass) => (touches++, find(Class)) },
    })
  }
  return () => touches
}

/** A wall of `size` the mover does touch, just below it, so a read that finds nothing cannot pass for a cheap one. */
const floorUnder = (game: Game, size: number): Solid => spawnSolid(game, [0, -size / 2 - 0.5], { width: size, height: size })

/** What one move read by `resolveSolidAxis` and one DynamicBody update cost once the index is built. */
function costOf(game: Game, walls: readonly Entity[]) {
  const mover = spawnAt(game, 'Mover', [0, 0])
  const body = spawnAt(game, 'Body', [0, 0]).add(DynamicBody, { vx: 3, vy: -3 })
  sameMove(mover, { axis: 'y', run: -0.1 })
  const touches = countTouches(walls)
  const contacts: Solid[] = []
  const { position } = mover
  position.y = -0.1
  const unitBox = () => ({ x: position.x, y: position.y, width: 1, height: 1 })
  resolveSolidAxis({ entity: mover, axis: 'y', previous: 0, body: unitBox, onContact: (solid) => contacts.push(solid) })
  const examined = [game.solidIndex.stats.examined]
  body.onUpdate(1 / 60)
  examined.push(game.solidIndex.stats.examined)
  expect([contacts.length, body.vx, body.vy]).toEqual([1, 3, 0])
  return { examined, touches: touches() }
}

describe('what a mover far from most Solids costs', () => {
  it('is the same with 10 Solids as with 500, and no far one is asked anything', () => {
    const costs = COUNTS.map((count) => {
      const game = makeGame()
      floorUnder(game, 1)
      return costOf(game, farWalls(game, count))
    })
    expect(costs[1]).toEqual(costs[0])
    expect(costs[1]).toEqual({ examined: [1, 1], touches: 0 })
  })

  it('is the same when the Solids, large ones, came after the first read of an empty scene', () => {
    const costs = COUNTS.map((count) => {
      const game = makeGame()
      expect(nearSolids(game.spawn('Early'), { left: 0, right: 1, top: 1, bottom: 0 })).toEqual([])
      floorUnder(game, 32)
      return costOf(game, farWalls(game, count, 32))
    })
    expect(costs[1]).toEqual(costs[0])
    expect(costs[1]).toEqual({ examined: [1, 1], touches: 0 })
  })

  it('files again only the Solid that moved', () => {
    const game = makeGame()
    const [moving, ...still] = farWalls(game, 500)
    const mover = game.spawn('Mover')
    sameMove(mover, { axis: 'x', run: 1 })
    const touches = countTouches(still)
    if (moving) moving.position.x = 1.5
    expect(nearSolids(mover, { left: 0, right: 2, top: 21, bottom: 19 })).toHaveLength(1)
    expect(touches()).toBe(0)
  })
})

describe('Solids no cell holds', () => {
  const PENTAGON: [number, number][] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.2], [0, 0.5], [-0.5, 0.2]]

  /** Polygons and a source of a game's own, all far but one of each. */
  function looseScene(count: number): Entity {
    const game = makeGame()
    for (const at of [[1, 0] as const, ...farPlaces(count, 10)]) spawnSolid(game, at, { shape: 'polygon', points: PENTAGON })
    const listed = spawnAt(game, 'Listed', [0, 0]).add(ListedSolids)
    listed.list = [[0, 1] as const, ...farPlaces(count, 10)].map(([offsetX, offsetY]) => derivedSolid(listed.entity, { offsetX, offsetY }))
    return game.spawn('Mover')
  }

  it('reach the solver only when they are near, the same ones with 10 as with 500', () => {
    for (const count of COUNTS) {
      const mover = looseScene(count)
      expect(nearSolids(mover, { left: -1, right: 1, top: 1, bottom: -1 })).toHaveLength(2)
      expect(nearSolids(mover, { left: -9, right: -8, top: 1, bottom: -1 })).toEqual([])
      expect(sameMove(mover, { axis: 'x', run: 1 }).blocked).toBe(true)
    }
  })
})
