import { describe, expect, it } from 'vitest'
import { collisionOverlap, type CollisionBody, type CollisionPoint } from './collision-shape'
import { Solid } from './components/solid'
import { Entity } from './entity'
import type { Game } from './game'
import { slopeRise, snapToSolidGround, solidsUnderfoot, walkSolidSlopes } from './solid-slope'

/** A right triangle rising to the right, normalized. */
const RAMP: CollisionPoint[] = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
]

interface World {
  spawn(name: string, x?: number, y?: number): Entity
  solid(x: number, y: number, props: Partial<Solid>): Solid
}

function makeWorld(): World {
  const entities: Entity[] = []
  const game = { entities, applyParamOverrides: () => {} } as unknown as Game
  const spawn = (name: string, x = 0, y = 0): Entity => {
    const entity = new Entity(game, name)
    entity.position.set(x, y, 0)
    entities.push(entity)
    return entity
  }
  return { spawn, solid: (x, y, props) => spawn('Solid', x, y).add(Solid, props) }
}

/** A floor whose top is y = 0, and a 4×2 ramp (about 26.6°) rising to the right from x = 2. */
function rampWorld(rampProps: Partial<Solid> = {}): World {
  const world = makeWorld()
  world.solid(0, -0.5, { width: 30, height: 1 })
  world.solid(4, 1, { width: 4, height: 2, shape: 'polygon', points: RAMP, ...rampProps })
  return world
}

const boxOf = (entity: Entity) => (): CollisionBody => ({
  x: entity.position.x,
  y: entity.position.y,
  width: 1,
  height: 1,
  shape: 'rectangle',
})

function solidBody(solid: Solid): CollisionBody {
  const { x, y } = solid.entity.position
  return { x, y, width: solid.width, height: solid.height, shape: solid.shape, points: solid.points }
}

/** Walks `entity` by `run` on x, grounded unless told otherwise, at the default 45° limit. */
function walk(entity: Entity, run: number, options: { grounded?: boolean; maxSlope?: number } = {}): boolean {
  const previous = entity.position.x
  entity.position.x += run
  return walkSolidSlopes({
    entity,
    previous,
    body: boxOf(entity),
    maxSlope: options.maxSlope ?? 45,
    grounded: options.grounded ?? true,
  })
}

describe('slopeRise', () => {
  it('is the run times the slope limit, judged over at least the 1/32 probe', () => {
    expect(slopeRise(0.15, 45)).toBeCloseTo(0.15, 5)
    expect(slopeRise(-0.15, 45)).toBeCloseTo(0.15, 5)
    expect(slopeRise(0, 45)).toBeCloseTo(1 / 32, 5)
    expect(slopeRise(1, 60)).toBeCloseTo(Math.sqrt(3), 5)
  })

  it('walks no slope at 0 or at a limit that is not a number, and stops at 89°', () => {
    expect(slopeRise(0.15, 0)).toBe(0)
    expect(slopeRise(0.15, -10)).toBe(0)
    expect(slopeRise(0.15, Number.NaN)).toBe(0)
    expect(slopeRise(1, 120)).toBeCloseTo(slopeRise(1, 89), 10)
  })
})

describe('walkSolidSlopes', () => {
  it('lifts a grounded walker over a walkable slope by the rise of its run', () => {
    const world = rampWorld()
    const walker = world.spawn('Walker', 1.5, 0.5)

    expect(walk(walker, 0.15)).toBe(false)

    expect(walker.position.x).toBeCloseTo(1.65, 10)
    expect(walker.position.y).toBeGreaterThan(0.5)
    expect(walker.position.y).toBeLessThanOrEqual(0.5 + slopeRise(0.15, 45))
  })

  it('stops at a surface steeper than the limit and at a wall', () => {
    const steep = makeWorld()
    steep.solid(0, -0.5, { width: 30, height: 1 })
    steep.solid(3, 1.5, { width: 2, height: 3, shape: 'polygon', points: RAMP })
    const climber = steep.spawn('Climber', 1.4, 0.5)
    const walled = rampWorld()
    walled.solid(-3, 2, { width: 1, height: 4 })
    const pusher = walled.spawn('Pusher', -2, 0.5)

    expect(walk(climber, 0.15)).toBe(true)
    expect(climber.position.x).toBeCloseTo(1.5, 3)
    expect(walk(pusher, -0.15)).toBe(true)
    expect(pusher.position.x).toBeCloseTo(-2, 3)
    expect(pusher.position.y).toBe(0.5)
  })

  it('treats every slope as a wall at a limit of 0', () => {
    const world = rampWorld()
    const walker = world.spawn('Walker', 1.5, 0.5)

    expect(walk(walker, 0.15, { maxSlope: 0 })).toBe(true)
    expect(walker.position.x).toBeCloseTo(1.5, 3)
  })

})

describe('walkSolidSlopes off the ground and into one-way Solids', () => {
  it('keeps an airborne walker flush against a walkable slope without stopping it', () => {
    const world = rampWorld()
    const jumper = world.spawn('Jumper', 1.5, 0.5)

    expect(walk(jumper, 0.15, { grounded: false })).toBe(false)
    expect(jumper.position.x).toBeCloseTo(1.5, 3)
    expect(jumper.position.y).toBe(0.5)
  })

  it('steps a grounded walker onto a one-way slope it walks into, never into it', () => {
    const world = rampWorld({ oneWay: true })
    const walker = world.spawn('Walker', 1.5, 0.5)

    for (let step = 0; step < 10; step++) expect(walk(walker, 0.15)).toBe(false)

    expect(walker.position.x).toBeCloseTo(3, 10)
    // On the slope: its leading foot (x = 3.5) rests on the surface at y = 0.75.
    expect(walker.position.y - 0.5).toBeCloseTo(0.75, 3)
  })

  it('passes a walker through the side of a one-way Solid too deep to step onto', () => {
    const world = makeWorld()
    world.solid(0, -0.5, { width: 30, height: 1 })
    const ledge = world.solid(3, 0.75, { width: 2, height: 0.5, oneWay: true })
    const walker = world.spawn('Walker', 1, 0.5)

    for (let step = 0; step < 10; step++) expect(walk(walker, 0.15)).toBe(false)

    expect(walker.position.x).toBeCloseTo(2.5, 10)
    expect(walker.position.y).toBe(0.5)
    expect(collisionOverlap(boxOf(walker)(), solidBody(ledge))).toBe(true)
  })
})

describe('snapToSolidGround and solidsUnderfoot', () => {
  it('moves a body down onto ground within the distance, and leaves it otherwise', () => {
    const world = makeWorld()
    world.solid(0, -0.5, { width: 10, height: 1 })
    const near = world.spawn('Near', 0, 0.6)
    const far = world.spawn('Far', 0, 1)

    expect(snapToSolidGround({ entity: near, body: boxOf(near), distance: 0.2 })).toBe(true)
    expect(near.position.y).toBeCloseTo(0.5, 3)
    expect(snapToSolidGround({ entity: far, body: boxOf(far), distance: 0.2 })).toBe(false)
    expect(far.position.y).toBe(1)
    expect(snapToSolidGround({ entity: far, body: boxOf(far), distance: 0 })).toBe(false)
  })

  it('names the Solids a body stands on, none in the air, and skips passed-through ones', () => {
    const world = makeWorld()
    const left = world.solid(-1, -0.5, { width: 2, height: 1 })
    const right = world.solid(1, -0.5, { width: 2, height: 1, oneWay: true })
    const standing = world.spawn('Standing', 0, 0.5)
    const flying = world.spawn('Flying', 0, 2)

    expect(solidsUnderfoot({ entity: standing, body: boxOf(standing) })).toEqual([left, right])
    expect(standing.position.y).toBe(0.5)
    expect(solidsUnderfoot({ entity: flying, body: boxOf(flying) })).toEqual([])
    expect(solidsUnderfoot({ entity: standing, body: boxOf(standing), passThrough: new Set([right]) })).toEqual([left])
  })
})
