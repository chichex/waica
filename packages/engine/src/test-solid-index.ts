// Test support for the Solid index tests (ADR 0065), excluded from builds: the
// same move read from the index and among the scene's full list.
import { expect } from 'vitest'
import type { CollisionBody } from './collision-shape.js'
import { Component } from './component.js'
import { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { sceneSolids, SOLID_SOURCE_SYMBOL, type SolidSource } from './scene-solids.js'
import { resolveSolidAxis, type CollisionAxis } from './solid-axis.js'

export type Point = readonly [x: number, y: number]

/** A game's own SolidSource: it tells nobody when its list changes. */
export class ListedSolids extends Component implements SolidSource {
  static override componentName = 'ListedSolids'
  readonly [SOLID_SOURCE_SYMBOL] = true
  list: Solid[] = []
  solids(): readonly Solid[] {
    return this.list
  }
}

export function spawnAt(game: Game, name: string, [x, y]: Point): Entity {
  const entity = game.spawn(name)
  entity.position.set(x, y, 0)
  return entity
}

/** A Solid, a unit box unless `props` say otherwise, on an entity of its own. */
export function spawnSolid(game: Game, at: Point, props: Partial<Solid> = {}): Solid {
  return spawnAt(game, 'Solid', at).add(Solid, props)
}

/** A Solid as a SolidSource derives it: it stands on `holder` but is none of its components. */
export function derivedSolid(holder: Entity, props: Partial<Solid> = {}): Solid {
  return Object.assign(new Solid(), { entity: holder, game: holder.game }, props)
}

/** Takes the index away: every mover of the Game reads `sceneSolids`, as before ADR 0065. */
export function withoutIndex(game: Game): Game {
  return Object.defineProperty(game, 'solidIndex', { value: undefined })
}

export interface AxisMove {
  axis: CollisionAxis
  run: number
  /** The height of the mover's box, one unit wide; 1 when absent. */
  height?: number
}

/** What a move comes to: where it stops, whether something stopped it, and which Solids it touched, by their place in `sceneSolids`. */
export interface MoveResult {
  at: number
  blocked: boolean
  contacts: number[]
}

/** Moves a box centered on `mover` along one axis among `solids`, or the ones the engine reads, and puts it back. */
function moveOf(mover: Entity, { axis, run, height = 1 }: AxisMove, solids?: readonly Solid[]): MoveResult {
  const { position } = mover
  const start = position[axis]
  const scene = sceneSolids(mover.game, mover)
  const contacts: number[] = []
  position[axis] = start + run
  const blocked = resolveSolidAxis({
    entity: mover,
    axis,
    previous: start,
    body: (): CollisionBody => ({ x: position.x, y: position.y, width: 1, height, shape: 'rectangle' }),
    onContact: (solid) => contacts.push(scene.indexOf(solid)),
    solids,
  })
  const at = position[axis]
  position[axis] = start
  return { at, blocked, contacts }
}

/** Makes a move with the index, expects the full list to give exactly the same, and returns it. */
export function sameMove(mover: Entity, move: AxisMove): MoveResult {
  const indexed = moveOf(mover, move)
  expect(indexed).toEqual(moveOf(mover, move, sceneSolids(mover.game, mover)))
  return indexed
}

/** Whether something stops a unit box walking right onto `at` from two units before it: the same with the index as with the full list. */
export function stopsAt(mover: Entity, [x, y]: Point): boolean {
  mover.position.set(x - 2, y, 0)
  return sameMove(mover, { axis: 'x', run: 2 }).blocked
}

/** A seeded linear congruential generator: the same numbers on every run. */
export function seeded(seed: number): (min: number, max: number) => number {
  let state = seed
  return (min, max) => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return min + (state / 4294967296) * (max - min)
  }
}
