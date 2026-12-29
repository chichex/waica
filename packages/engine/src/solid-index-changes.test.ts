// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { AnimatedSprite } from './components/animated-sprite.js'
import { Solid } from './components/solid.js'
import { Tilemap } from './components/tilemap.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { derivedSolid, ListedSolids, spawnAt, spawnSolid, stopsAt } from './test-solid-index.js'
import { makeGame, renderFrame, stepFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #397, ADR 0065: one case per other way a Solid changes. Each reads the
// index first, so it is built and filed, then changes the scene and reads it
// again; `stopsAt` also compares every read with the full list.

useSpriteBatchTestEnvironment()

/** A Game with a mover, and a unit Solid far away. */
function world(): { game: Game; mover: Entity } {
  const game = makeGame()
  spawnSolid(game, [50, 50])
  return { game, mover: game.spawn('Mover') }
}

/** A Clip Target of a game's own: nothing tells when it flips. */
class OwnClipTarget extends Component {
  static override componentName = 'OwnClipTarget'
  readonly clipNames: readonly string[] = []
  readonly clipFinished = false
  flipX = false
  play(): void {}
}

describe('a Solid whose entity turns', () => {
  it('is found on the side it turned to by a negative x scale', () => {
    const { game, mover } = world()
    const wall = spawnSolid(game, [0, 0], { offsetX: 4 })
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [-4, 0])]).toEqual([true, false])
    wall.entity.scale.x = -1
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [-4, 0])]).toEqual([false, true])
  })

  it('is found on the side it turned to by the flip of any Clip Target', () => {
    const { game, mover } = world()
    const own = spawnSolid(game, [0, 0], { offsetX: 4 }).entity.add(OwnClipTarget)
    const stock = spawnSolid(game, [0, 9], { offsetX: 4 }).entity.add(AnimatedSprite)
    expect([stopsAt(mover, [-4, 0]), stopsAt(mover, [-4, 9])]).toEqual([false, false])
    own.flipX = true
    stock.setFlipX(true)
    expect([stopsAt(mover, [-4, 0]), stopsAt(mover, [-4, 9])]).toEqual([true, true])
  })
})

describe('a Solid something else moves', () => {
  it('goes with the parent it hangs from', () => {
    const { game, mover } = world()
    const parent = game.spawn('Parent')
    spawnSolid(game, [4, 0]).entity.attach(parent)
    expect(stopsAt(mover, [4, 0])).toBe(true)
    parent.position.y = 5
    stepFrame(game)
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [4, 5])]).toEqual([false, true])
  })

  it('mirrors another way once its scene’s projection changes, and drawing it changes nothing', () => {
    const { game, mover } = world()
    const wall = spawnSolid(game, [0, 0], { offsetX: 4 })
    wall.entity.scale.x = -1
    expect([stopsAt(mover, [-4, 0]), stopsAt(mover, [0, 4])]).toEqual([true, false])
    game.setSceneRender({ projection: 'isometric' })
    expect([stopsAt(mover, [-4, 0]), stopsAt(mover, [0, 4])]).toEqual([false, true])

    wall.entity.position.set(3, 0, 0)
    expect(stopsAt(mover, [3, 4])).toBe(true)
    const changed = vi.spyOn(game.solidIndex, 'changed')
    renderFrame(game)
    expect(wall.entity.node.position.y).toBe(-1.5)
    expect(changed).not.toHaveBeenCalled()

    game.setSceneRender()
    expect([stopsAt(mover, [-1, 0]), stopsAt(mover, [3, 4])]).toEqual([true, false])
  })
})

describe('a polygon Solid edited in place', () => {
  it('is read with the points it has now, valid or not', () => {
    const { game, mover } = world()
    const wedge = spawnSolid(game, [6, 0], { shape: 'polygon', points: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] })
    expect(stopsAt(mover, [4, 0])).toBe(false)
    defined(wedge.points[0])[0] = -2
    defined(wedge.points[3])[0] = -2
    expect(stopsAt(mover, [4, 0])).toBe(true)
    defined(wedge.points[0])[0] = Number.NaN
    expect(stopsAt(mover, [4, 0])).toBe(false)
    // Points that are none read as the default triangle, as everywhere.
    Object.assign(wedge, { points: null })
    expect(stopsAt(mover, [6, 0])).toBe(true)
  })
})

describe('a component taken out of `components` by hand', () => {
  const takeOut = (component: Component): void => {
    const { components } = component.entity
    components.splice(components.indexOf(component), 1)
  }

  it('stops nothing any more, and a second Solid takes its place', () => {
    const { game, mover } = world()
    const first = spawnSolid(game, [4, 0])
    const second = first.entity.add(Solid, { offsetY: 5 })
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [4, 5])]).toEqual([true, false])
    takeOut(first)
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [4, 5])]).toEqual([false, true])
    takeOut(second)
    expect(stopsAt(mover, [4, 5])).toBe(false)
  })

  it('takes the Solids of a Tilemap or of any other source with it', () => {
    const { game, mover } = world()
    const map = spawnAt(game, 'Map', [3.5, -0.5]).add(Tilemap, { cells: [0], solidTiles: [0] })
    const listed = spawnAt(game, 'Listed', [4, 5]).add(ListedSolids)
    listed.list = [derivedSolid(listed.entity)]
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [4, 5])]).toEqual([true, true])
    takeOut(map)
    takeOut(listed)
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [4, 5])]).toEqual([false, false])
  })
})

/** A Tilemap subclass with `solids()` of its own: one more, wherever the game puts it. */
class GuardedMap extends Tilemap {
  guard: Solid | null = null
  override solids(): readonly Solid[] {
    return this.guard ? [...super.solids(), this.guard] : super.solids()
  }
}

describe('a component that derives Solids', () => {
  it('as a Tilemap, is read again after its cells, solid tiles or cell size change, or it moves', () => {
    const { game, mover } = world()
    // Two unit cells whose centers are (4, 0) and (4, 1).
    const map = spawnAt(game, 'Map', [3.5, -0.5]).add(Tilemap, { mapWidth: 1, mapHeight: 2, cells: [0, 1], solidTiles: [0] })
    const stops = (): boolean[] => [stopsAt(mover, [4, 0]), stopsAt(mover, [4, 1]), stopsAt(mover, [4, 8])]
    expect(stops()).toEqual([true, false, false])
    map.cells = [1, 0]
    expect(stops()).toEqual([false, true, false])
    map.solidTiles = [0, 1]
    expect(stops()).toEqual([true, true, false])
    map.cellSize = 5
    expect(stops()).toEqual([true, true, true])
    map.entity.position.x = 30
    expect(stops()).toEqual([false, false, false])
    map.entity.position.x = 3.5
    defined(map.solids()[0]).width = 0
    expect(stops()).toEqual([false, false, true])
  })

  it('as a game’s own source or a Tilemap that adds its own, is asked again on every read', () => {
    const { game, mover } = world()
    const listed = spawnAt(game, 'Listed', [4, 0]).add(ListedSolids)
    const guarded = spawnAt(game, 'Guarded', [3.5, 4.5]).add(GuardedMap, { cells: [0], solidTiles: [0] })
    const stops = (): boolean[] => [[4, 0], [4, 5], [4, 9]].map(([x = 0, y = 0]) => stopsAt(mover, [x, y]))
    expect(stops()).toEqual([false, true, false])
    listed.list.push(derivedSolid(listed.entity))
    guarded.guard = derivedSolid(guarded.entity, { offsetX: 0.5, offsetY: 4.5 })
    expect(stops()).toEqual([true, true, true])
    listed.list.length = 0
    guarded.guard = null
    expect(stops()).toEqual([false, true, false])
  })
})

/** Leaves a Solid behind as it is destroyed. */
class LeavesCrate extends Component {
  static override componentName = 'LeavesCrate'
  override onDestroy(): void {
    spawnSolid(this.game, [8, 0])
    // A mover may read in the middle of the unload, too.
    stopsAt(this.game.spawn('Witness'), [8, 0])
  }
}

describe('a scene that ends', () => {
  it('takes its Solids along, and leaves the ones spawned as it was destroyed', () => {
    const { game, mover } = world()
    spawnSolid(game, [4, 0]).entity.add(LeavesCrate)
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [8, 0])]).toEqual([true, false])
    game.unloadScene()

    const next = game.spawn('Mover')
    expect([stopsAt(next, [4, 0]), stopsAt(next, [8, 0])]).toEqual([false, true])
    spawnSolid(game, [4, 0], { width: 0.5 })
    expect(stopsAt(next, [4, 0])).toBe(true)
  })

  it('and an entity destroyed on its own stops nothing from then on, whatever a game still does to it', () => {
    const { game, mover } = world()
    const wall = spawnSolid(game, [4, 0])
    expect(stopsAt(mover, [4, 0])).toBe(true)
    wall.entity.destroy()
    expect(stopsAt(mover, [4, 0])).toBe(false)
    wall.entity.position.y = 5
    wall.entity.add(Solid)
    expect(stopsAt(mover, [4, 5])).toBe(false)
  })
})
