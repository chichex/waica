import { describe, expect, it } from 'vitest'
import { collisionOverlap, type CollisionBody, type CollisionPoint, type CollisionShape } from './collision-shape'
import { collisionBody } from './collision-body'
import { Solid } from './components/solid'
import { Entity } from './entity'
import type { Game } from './game'
import { resolveSolidAxis, type CollisionAxis } from './solid-axis'

// PR #372 review: resolveSolidAxis looks a second time for Solids a body
// passed between two samples. A box at least one sample long cannot pass
// one, so it skips that look; a thinner box still needs it.

/** A right triangle rising to the right, normalized: a thin top corner. */
const RAMP: CollisionPoint[] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]]

function makeGame(): Game {
  return { entities: [], applyParamOverrides: () => {} } as unknown as Game
}

function solidAt(game: Game, [x, y]: [number, number], props: Partial<Solid>): Solid {
  const entity = new Entity(game, 'Solid')
  entity.position.set(x, y, 0)
  game.entities.push(entity)
  return entity.add(Solid, props)
}

/** A seeded linear congruential generator: the same cases on every run. */
function seeded(seed: number): (min: number, max: number) => number {
  let state = seed
  return (min, max) => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return min + (state / 4294967296) * (max - min)
  }
}

const SHAPES: readonly CollisionShape[] = ['rectangle', 'polygon', 'circle']

/** One random move of a random box among three random Solids, thin ones and thin-cornered ones included. */
function randomMove(random: (min: number, max: number) => number) {
  const game = makeGame()
  const solids = [0, 1, 2].map(() =>
    solidAt(game, [random(-0.5, 4), random(-1, 1)], {
      width: random(0.01, 1),
      height: random(0.01, 1.5),
      shape: SHAPES[Math.floor(random(0, 3))],
      points: RAMP,
    }),
  )
  const walker = new Entity(game, 'Walker')
  const width = random(0.1, 2)
  const height = random(0.1, 2)
  const body = (): CollisionBody => ({ x: walker.position.x, y: walker.position.y, width, height })
  const axis: CollisionAxis = random(0, 1) < 0.5 ? 'x' : 'y'
  const run = random(-4, 4)
  return { walker, solids, body, axis, run }
}

const inside = (body: CollisionBody, solids: readonly Solid[]): Solid[] =>
  solids.filter((solid) => collisionOverlap(body, collisionBody(solid)))

describe('resolveSolidAxis with a box (PR #372 review)', () => {
  it('never ends a box at least a sample long inside a Solid it started outside of', () => {
    const random = seeded(342)
    let blocked = 0
    for (let move = 0; move < 2000; move++) {
      const { walker, solids, body, axis, run } = randomMove(random)
      const before = new Set(inside(body(), solids))
      walker.position[axis] += run
      if (resolveSolidAxis({ entity: walker, axis, previous: 0, body })) blocked++
      expect(inside(body(), solids).filter((solid) => !before.has(solid))).toEqual([])
    }
    // Enough of the moves were stopped for the contacts to have been tested.
    expect(blocked).toBeGreaterThan(300)
  })

  it('still stops a box shorter than a sample at a thin Solid it passed, not inside it', () => {
    const game = makeGame()
    // A 0.02 box moving 0.05, one sample: its right edge passes a 0.003 sliver
    // (x 0.036..0.039) and a wall from x 0.055 stops it with the sliver inside it.
    const sliver = solidAt(game, [0.0375, 0], { width: 0.003, height: 1 })
    solidAt(game, [0.0775, 0], { width: 0.045, height: 1 })
    const walker = new Entity(game, 'Walker')
    const body = (): CollisionBody => ({ x: walker.position.x, y: walker.position.y, width: 0.02, height: 0.02 })
    const contacts: Solid[] = []
    walker.position.x = 0.05

    expect(resolveSolidAxis({ entity: walker, axis: 'x', previous: 0, body, onContact: (solid) => contacts.push(solid) })).toBe(true)
    expect(contacts).toEqual([sliver])
    expect(walker.position.x).toBeCloseTo(0.026, 3)
  })
})
