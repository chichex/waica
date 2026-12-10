import { describe, expect, it, vi } from 'vitest'
import { GameTime, type Entity, type Game } from '@waica/engine'
import { Collectible } from './collectible'
import { Health } from './health'

/** A game with the stats, events and time a pickup and a Health touch, and the mocks it records with. */
function makeGame(): { game: Game; add: ReturnType<typeof vi.fn>; emit: ReturnType<typeof vi.fn> } {
  const add = vi.fn()
  const emit = vi.fn()
  const game = { time: new GameTime(), stats: { add, set: vi.fn() }, events: { emit } } as unknown as Game
  return { game, add, emit }
}

/** An entity carrying exactly `components`, wired to `game`, with its destroy mock. */
function makeEntity(game: Game, name: string, ...components: Array<Collectible | Health>): Entity {
  const entity = {
    name,
    game,
    alive: true,
    destroy: vi.fn(),
    get: (Class: abstract new () => unknown) => components.find((component) => component instanceof Class),
    has: (Class: abstract new () => unknown) => components.some((component) => component instanceof Class),
  } as unknown as Entity
  for (const component of components) {
    component.entity = entity
    component.game = game
  }
  return entity
}

/** Collects a pickup with `props` into `collector`; returns its destroy mock. */
function collect(props: Partial<Collectible>, collector: Entity, game: Game): ReturnType<typeof vi.fn> {
  const pickup = Object.assign(new Collectible(), props)
  const destroy = vi.fn()
  makeEntity(game, 'Pickup', pickup).destroy = destroy
  pickup.onCollide(collector)
  return destroy
}

describe('Collectible heal (issue #201)', () => {
  it('heals the collector by `heal`, capped at its max, and still counts and destroys itself', () => {
    const { game, add } = makeGame()
    const health = Object.assign(new Health(), { max: 3, current: 1 })
    const player = makeEntity(game, 'Player', health)

    const destroyed = collect({ heal: 1 }, player, game)
    expect(health.current).toBe(2)
    expect(add).toHaveBeenCalledWith('points', 1)
    expect(destroyed).toHaveBeenCalledOnce()

    collect({ heal: 5 }, player, game)
    expect(health.current).toBe(3)
  })

  it('heals nothing by default, and a collector without Health just collects', () => {
    const { game, emit } = makeGame()
    const health = Object.assign(new Health(), { max: 3, current: 1 })
    collect({}, makeEntity(game, 'Player', health), game)
    expect(health.current).toBe(1)

    const destroyed = collect({ heal: 2 }, makeEntity(game, 'Rock'), game)
    expect(destroyed).toHaveBeenCalledOnce()
    expect(emit).toHaveBeenCalledWith('collect', 1)
  })

  it('declares heal as an inspector param with a 0 default', () => {
    expect(Collectible.params.heal).toMatchObject({ min: 0 })
    expect(new Collectible().heal).toBe(0)
  })
})
