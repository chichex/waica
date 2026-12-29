// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import type { CollisionPoint, CollisionShape } from './collision-shape.js'
import { Component } from './component.js'
import { DynamicBody } from './components/dynamic-body.js'
import { Solid } from './components/solid.js'
import { Tilemap } from './components/tilemap.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { nearSolids, sceneSolids } from './scene-solids.js'
import { moveSolid } from './solid-move.js'
import type { SolidBodyOptions } from './solid-slope.js'
import {
  derivedSolid,
  ListedSolids,
  sameMove,
  seeded,
  spawnAt,
  spawnSolid,
  stopsAt,
  withoutIndex,
  type AxisMove,
} from './test-solid-index.js'
import { makeGame, stepFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #397, ADR 0065: 2D movement reads the Solids near it from an index,
// and nothing about a move may differ from one among the scene's full list.

useSpriteBatchTestEnvironment()

const SHAPES: readonly CollisionShape[] = ['rectangle', 'circle', 'polygon']
const RAMP: CollisionPoint[] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]]
const SQUARE: CollisionPoint[] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]

/** A scene of random Solids, a mover among them and the numbers that change it. */
class RandomScene {
  readonly game = makeGame()
  readonly mover = this.game.spawn('Mover')
  readonly random: (min: number, max: number) => number

  constructor(seed: number) {
    this.random = seeded(seed)
    for (let count = 0; count < 12; count++) this.spawn()
  }

  at = (): [number, number] => [this.random(-5, 5), this.random(-5, 5)]
  one = <T>(list: readonly T[]): T => defined(list[Math.floor(this.random(0, list.length))])
  solid = (): Solid => this.one(sceneSolids(this.game))

  spawn(): void {
    if (sceneSolids(this.game).length >= 20) return
    spawnSolid(this.game, this.at(), {
      width: this.random(0.1, 3),
      height: this.random(0.1, 3),
      offsetX: this.random(-1, 1),
      shape: this.one(SHAPES),
      points: RAMP,
    })
  }

  destroy(): void {
    if (sceneSolids(this.game).length > 6) this.solid().entity.destroy()
  }
}

/** Every way a game changes an ordinary Solid, and leaves it one: standing on another entity has its own case below. */
const CHANGES: readonly ((scene: RandomScene) => void)[] = [
  (scene) => { scene.solid().entity.position.x = scene.random(-5, 5) },
  (scene) => { scene.solid().entity.position.y = scene.random(-5, 5) },
  (scene) => { scene.solid().entity.position.set(...scene.at(), 0) },
  (scene) => { scene.solid().entity.position.copy(new THREE.Vector3(...scene.at(), 0)) },
  (scene) => { scene.solid().entity.position.add(new THREE.Vector3(scene.random(-2, 2), scene.random(-2, 2), 0)) },
  (scene) => { scene.solid().width = scene.random(0.1, 3) },
  (scene) => { scene.solid().height = scene.random(0.1, 3) },
  (scene) => { scene.solid().offsetX = scene.random(-2, 2) },
  (scene) => { scene.solid().offsetY = scene.random(-2, 2) },
  (scene) => { scene.solid().shape = scene.one(SHAPES) },
  (scene) => { scene.solid().points = scene.one([RAMP, SQUARE]) },
  (scene) => { scene.solid().oneWay = scene.random(0, 1) < 0.5 },
  (scene) => { scene.solid().entity.scale.x *= -1 },
  (scene) => { moveSolid(scene.solid(), scene.random(-2, 2), scene.random(-2, 2)) },
  (scene) => { scene.spawn() },
  (scene) => { scene.destroy() },
]

const MOVES: readonly AxisMove[] = [
  { axis: 'x', run: 1.5 },
  { axis: 'x', run: -1.5 },
  { axis: 'y', run: 1.5 },
  { axis: 'y', run: -1.5 },
]

describe('movement read from the Solid index', () => {
  it.each([397, 1, 70])('is the same as among the full list after each of 600 random changes (seed %i)', (seed) => {
    const scene = new RandomScene(seed)
    let blocked = 0
    for (let change = 0; change < 600; change++) {
      scene.one(CHANGES)(scene)
      scene.mover.position.set(...scene.at(), 0)
      for (const move of MOVES) if (sameMove(scene.mover, move).blocked) blocked++
    }
    // Enough of the moves were stopped for the contacts to have been compared.
    expect(blocked).toBeGreaterThan(300)
  })
})

/** A unit body that moving Solids carry and push, the way a motor opts in (ADR 0042). */
class Rider extends Component {
  static override componentName = 'Rider'
  getSolidRider(): SolidBodyOptions {
    const { position } = this.entity
    return { entity: this.entity, body: () => ({ x: position.x, y: position.y, width: 1, height: 1 }) }
  }
}

/** Where crates that fly about a walled room and what stands on a platform are, step by step. */
function traceOf(game: Game): number[] {
  const random = seeded(42)
  for (const [x, y] of [[0, -6], [0, 6]] as const) spawnSolid(game, [x, y], { width: 14, height: 1 })
  for (const [x, y] of [[-6, 0], [6, 0], [3, 2]] as const) spawnSolid(game, [x, y], { width: 1, height: y === 2 ? 1 : 12 })
  const platform = spawnSolid(game, [-3, 0], { width: 2, height: 0.5 })
  const rider = spawnAt(game, 'Rider', [-3, 0.75])
  rider.add(Rider)
  const crates = Array.from({ length: 5 }, () => spawnAt(game, 'Crate', [random(-1, 1), random(-4, 4)]).add(DynamicBody))
  const trace: number[] = []
  for (let step = 0; step < 200; step++) {
    for (const crate of crates) if (random(0, 1) < 0.1) Object.assign(crate, { vx: random(-30, 30), vy: random(-30, 30) })
    moveSolid(platform, Math.cos(step / 15) / 8, Math.sin(step / 9) / 10)
    stepFrame(game)
    for (const entity of [rider, ...crates.map((crate) => crate.entity)]) trace.push(entity.position.x, entity.position.y)
  }
  return trace
}

describe('a whole scene of movers', () => {
  it('goes the same way, step by step, with the index as without it', () => {
    const trace = traceOf(makeGame())
    expect(trace).toEqual(traceOf(withoutIndex(makeGame())))
    expect(new Set(trace).size).toBeGreaterThan(500)
  })
})

/** Spawns one Solid of each kind the index keeps apart, their left faces all at x = 2, one above the other. */
function wallOfEveryKind(game: Game): void {
  const old = spawnAt(game, 'Old', [2.5, 0])
  spawnSolid(game, [2.5, 1])
  spawnAt(game, 'Map', [2, 1.5]).add(Tilemap, { mapWidth: 1, mapHeight: 2, cells: [0, 0], solidTiles: [0] })
  const listed = spawnAt(game, 'Listed', [2.5, 4]).add(ListedSolids)
  listed.list = [derivedSolid(listed.entity), derivedSolid(listed.entity, { offsetY: 1 })]
  spawnSolid(game, [2.5, 6], { shape: 'polygon', points: SQUARE })
  const both = spawnAt(game, 'Both', [2.5, 7])
  const source = both.add(ListedSolids)
  source.list = [derivedSolid(both, { offsetY: 1 })]
  both.add(Solid)
  // Read once before the oldest entity gets its Solid: it still comes first.
  stopsAt(game.spawn('Early'), [2.5, 0])
  old.add(Solid)
}

describe('the order of the contacts', () => {
  it('is the scene’s, whatever kinds of Solid a move touches at once', () => {
    const game = makeGame()
    wallOfEveryKind(game)
    const mover = spawnAt(game, 'Mover', [0, 4])
    const { contacts } = sameMove(mover, { axis: 'x', run: 3, height: 12 })
    expect(contacts).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })
})

/** A Solid whose width is computed, so no write of it can be heard. */
class BreathingWall extends Solid {
  reach = 0.2
  constructor() {
    super()
    Object.defineProperty(this, 'width', { configurable: true, enumerable: true, get: () => this.reach })
  }
}

describe('Solids the index cannot file', () => {
  const near = (mover: Entity): Solid[] => nearSolids(mover, { left: 90, right: 91, top: 91, bottom: 90 })

  it('stop a body all the same: a huge one, and one whose width is computed', () => {
    const game = makeGame()
    const mover = game.spawn('Mover')
    spawnSolid(game, [20, 20])
    spawnSolid(game, [5000, -3], { width: 10000, height: 1 })
    const wall = spawnAt(game, 'Wall', [5, 5]).add(BreathingWall)
    expect([stopsAt(mover, [1, -3]), stopsAt(mover, [2, 5])]).toEqual([true, false])
    wall.reach = 6
    expect(stopsAt(mover, [2, 5])).toBe(true)
    expect(near(mover)).toEqual([])
  })

  it('are always read while they have no finite size, and filed once they get one', () => {
    const game = makeGame()
    const mover = game.spawn('Mover')
    const wall = spawnSolid(game, [3, 0], { width: Number.NaN })
    expect(stopsAt(mover, [3, 0])).toBe(false)
    expect(near(mover)).toEqual([wall])
    wall.width = 1
    expect(stopsAt(mover, [3, 0])).toBe(true)
    expect(near(mover)).toEqual([])
  })

  it('and a move too long for the grid is still stopped by the wall on its way', () => {
    const game = makeGame()
    const mover = game.spawn('Mover')
    spawnSolid(game, [600, 0])
    const { blocked, at } = sameMove(mover, { axis: 'x', run: 1000 })
    expect(blocked).toBe(true)
    expect(at).toBeCloseTo(599, 3)
  })
})

describe('a Solid made to stand on another entity', () => {
  it('is compared one by one while it does, and filed again once it is back on its own', () => {
    const game = makeGame()
    const mover = game.spawn('Mover')
    const other = spawnAt(game, 'Other', [4, 5])
    const wall = spawnSolid(game, [4, 0])
    const own = wall.entity
    /** How many Solids a read far from all of them compares: the ones no cell holds. */
    const compared = (): number => {
      nearSolids(mover, { left: 90, right: 91, top: 91, bottom: 90 })
      return game.solidIndex.stats.examined
    }
    expect([stopsAt(mover, [4, 0]), compared()]).toEqual([true, 0])
    wall.entity = other
    expect([stopsAt(mover, [4, 0]), stopsAt(mover, [4, 5]), compared()]).toEqual([false, true, 1])
    other.position.y = 9
    expect([stopsAt(mover, [4, 5]), stopsAt(mover, [4, 9])]).toEqual([false, true])
    wall.entity = own
    expect([stopsAt(mover, [4, 9]), stopsAt(mover, [4, 0]), compared()]).toEqual([false, true, 0])
  })
})

describe('an entity with no Solid', () => {
  const isPlain = (entity: Entity): boolean =>
    ['x', 'y'].every((axis) => 'value' in defined(Object.getOwnPropertyDescriptor(entity.position, axis)))

  it('keeps a plain position, before and after a read', () => {
    const game = makeGame()
    const crate = spawnAt(game, 'Crate', [0, 0]).add(DynamicBody, { vx: 1 }).entity
    const wall = spawnSolid(game, [3, 0]).entity
    expect([isPlain(crate), isPlain(wall)]).toEqual([true, true])
    stepFrame(game)
    expect([isPlain(crate), isPlain(wall)]).toEqual([true, false])
  })
})
