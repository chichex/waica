import { describe, expect, it } from 'vitest'
import type { CollisionBody } from './collision-shape'
import { DynamicBody } from './components/dynamic-body'
import { Solid } from './components/solid'
import { Entity } from './entity'
import type { Game } from './game'
import { GameTime } from './game-time'
import { resolveSolidAxis } from './solid-axis'
import { createSpatialQuery } from './spatial-query'

interface World {
  game: Game
  spawn(name: string, x?: number, y?: number): Entity
  /** A 4×0.5 one-way platform whose top is at y = 1. */
  platform(): Solid
}

function makeWorld(): World {
  const entities: Entity[] = []
  const game = {
    entities,
    projection: null,
    applyParamOverrides: () => {},
    time: new GameTime(),
    removeEntity(entity: Entity) {
      const index = entities.indexOf(entity)
      if (index >= 0) entities.splice(index, 1)
    },
  } as unknown as Game
  Object.defineProperty(game, 'query', { value: createSpatialQuery(game) })
  const spawn = (name: string, x = 0, y = 0): Entity => {
    const entity = new Entity(game, name)
    entity.position.set(x, y, 0)
    entities.push(entity)
    return entity
  }
  return {
    game,
    spawn,
    platform: () => spawn('Ledge', 0, 0.75).add(Solid, { width: 4, height: 0.5, oneWay: true }),
  }
}

const unitBody = (entity: Entity) => (): CollisionBody => ({
  x: entity.position.x,
  y: entity.position.y,
  width: 1,
  height: 1,
  shape: 'rectangle',
})

interface Move {
  axis: 'x' | 'y'
  by: number
  passThrough?: ReadonlySet<Solid>
}

/** Moves `entity` along one axis and resolves it, as a motor would. */
function move(entity: Entity, { axis, by, passThrough }: Move): boolean {
  const previous = entity.position[axis]
  entity.position[axis] += by
  return resolveSolidAxis({ entity, axis, previous, body: unitBody(entity), passThrough })
}

describe('one-way Solids in resolveSolidAxis (issue #286)', () => {
  it('stops a body coming down onto it from above, flush on its top', () => {
    const world = makeWorld()
    world.platform()
    const body = world.spawn('Body', 0, 2)

    expect(move(body, { axis: 'y', by: -2 })).toBe(true)
    expect(body.position.y).toBeCloseTo(1.5, 3)
  })

  it('lets a body pass up through it from below and sideways through it', () => {
    const world = makeWorld()
    world.platform()
    const rising = world.spawn('Rising', 0, -0.5)
    const walking = world.spawn('Walking', -3, 0.75)

    expect(move(rising, { axis: 'y', by: 2 })).toBe(false)
    expect(rising.position.y).toBe(1.5)
    expect(move(walking, { axis: 'x', by: 6 })).toBe(false)
    expect(walking.position.x).toBe(3)
  })

  it('lets a body that is already inside it fall out of it', () => {
    const world = makeWorld()
    world.platform()
    const sunk = world.spawn('Sunk', 0, 1.2)

    expect(move(sunk, { axis: 'y', by: -2 })).toBe(false)
    expect(sunk.position.y).toBeCloseTo(-0.8, 10)
  })

  it('ignores every passed-through Solid, one-way or not', () => {
    const world = makeWorld()
    const ledge = world.platform()
    const floor = world.spawn('Floor', 0, -2.5).add(Solid, { width: 10, height: 1 })
    const dropping = world.spawn('Dropping', 0, 1.5)

    expect(move(dropping, { axis: 'y', by: -4, passThrough: new Set([ledge]) })).toBe(true)
    expect(dropping.position.y).toBeCloseTo(-1.5, 3)
    expect(move(world.spawn('Ghost', 0, 1.5), { axis: 'y', by: -6, passThrough: new Set([ledge, floor]) })).toBe(false)
  })
})

describe('one-way Solids and physical rays (issue #286)', () => {
  it('stops only a ray going down onto its top', () => {
    const world = makeWorld()
    const ledge = world.platform()

    const down = world.game.query.ray(0, 3, 0, -1, 10)
    expect(down?.solid).toBe(ledge)
    expect(down?.point.y).toBeCloseTo(1, 10)
    expect(world.game.query.ray(0, 3, 0.5, -1, 10)?.solid).toBe(ledge)
    expect(world.game.query.ray(0, -2, 0, 1, 10)).toBeNull()
    expect(world.game.query.ray(-5, 0.75, 1, 0, 10)).toBeNull()
    expect(world.game.query.ray(0, 0.75, 0, -1, 10)).toBeNull()
  })

  it('still lets a ray reach the regular Solid behind it', () => {
    const world = makeWorld()
    world.platform()
    const wall = world.spawn('Wall', 0, 3).add(Solid, { width: 4, height: 1 })

    expect(world.game.query.ray(0, -2, 0, 1, 10)?.solid).toBe(wall)
  })
})

describe('one-way Solids and DynamicBody (issue #286)', () => {
  it('lands on it from above and rises through it from below', () => {
    const world = makeWorld()
    world.platform()
    const falling = world.spawn('Falling', 0, 3).add(DynamicBody, { vy: -10 })
    const rising = world.spawn('Rising', 0, -1).add(DynamicBody, { vy: 10 })

    falling.onUpdate(0.25)
    rising.onUpdate(0.25)

    expect(falling.entity.position.y).toBeCloseTo(1.5, 3)
    expect(falling.vy).toBe(0)
    expect(rising.entity.position.y).toBe(1.5)
    expect(rising.vy).toBe(10)
  })

  it('never pushes a body out of it the way it recovers from a regular overlap', () => {
    const world = makeWorld()
    world.platform()
    const inside = world.spawn('Inside', 0, 1).add(DynamicBody)

    inside.onUpdate(0.1)

    expect(inside.entity.position.x).toBe(0)
    expect(inside.entity.position.y).toBe(1)
  })
})
