import { describe, expect, it } from 'vitest'
import {
  makePlatformerWorld,
  RAMP_UP_LEFT,
  RAMP_UP_RIGHT,
  type PlatformerWorld,
} from './test-platformer-world'

/** The motor's feet rest on y = 0 when its center is here (hitbox height 0.95). */
const ON_FLOOR = 0.475

/** A floor at y = 0, a 4×2 ramp (about 26.6°) up from x = 2 to a ledge whose top is y = 2 from x = 6 to 12. */
function rampLevel(ramp: { oneWay?: boolean } = {}): PlatformerWorld {
  const world = makePlatformerWorld(0, ON_FLOOR)
  world.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
  world.addSolid({ x: 4, y: 1, width: 4, height: 2, points: RAMP_UP_RIGHT, ...ramp })
  world.addSolid({ x: 9, y: 1.75, width: 6, height: 0.5, ...ramp })
  world.run(2)
  return world
}

/** Holds `action` for `frames` Simulation Steps; whether the motor stayed grounded on every one. */
function holdFor(world: PlatformerWorld, action: string, frames: number): boolean {
  let grounded = true
  world.hold(action)
  world.run(frames, () => {
    grounded &&= world.motor.grounded
  })
  world.release(action)
  return grounded
}

describe('PlatformerMotor on slopes (issue #286)', () => {
  it('runs up a walkable ramp without leaving the ground or losing speed', () => {
    const world = rampLevel()
    const { motor } = world
    let slowest = Infinity

    world.hold('right')
    world.run(30)
    world.run(30, () => {
      slowest = Math.min(slowest, motor.vx)
    })
    world.release('right')

    expect(motor.grounded).toBe(true)
    expect(slowest).toBeGreaterThan(8.5)
    expect(motor.entity.position.x).toBeGreaterThan(6.5)
    expect(motor.entity.position.y).toBeCloseTo(2 + ON_FLOOR, 3)
  })

  it('stays grounded on every step of the way up and back down', () => {
    const world = rampLevel()

    expect(holdFor(world, 'right', 60)).toBe(true)
    world.run(30)
    expect(holdFor(world, 'left', 90)).toBe(true)
    expect(world.motor.entity.position.x).toBeLessThan(1)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 3)
  })

})

describe('PlatformerMotor walking down slopes (issue #286)', () => {
  it('walks down a ramp that falls to the right as well', () => {
    const world = makePlatformerWorld(0, 2 + ON_FLOOR)
    world.addSolid({ x: 0, y: 1, width: 4, height: 2 })
    world.addSolid({ x: 4, y: 1, width: 4, height: 2, points: RAMP_UP_LEFT })
    world.addSolid({ x: 10, y: -0.5, width: 8, height: 1 })
    world.run(2)

    expect(holdFor(world, 'right', 60)).toBe(true)
    expect(world.motor.entity.position.x).toBeGreaterThan(7)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 3)
  })

})

describe('PlatformerMotor at steep slopes and ledges (issue #286)', () => {
  it('stops at a slope steeper than maxSlope, and at any slope when it is 0', () => {
    const steep = makePlatformerWorld(0, ON_FLOOR)
    steep.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
    steep.addSolid({ x: 3, y: 1.5, width: 2, height: 3, points: RAMP_UP_RIGHT })
    const flat = rampLevel()
    flat.motor.maxSlope = 0

    holdFor(steep, 'right', 60)
    holdFor(flat, 'right', 60)

    expect(steep.motor.entity.position.x).toBeCloseTo(1.55, 3)
    expect(steep.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 3)
    expect(flat.motor.entity.position.x).toBeCloseTo(1.55, 3)
    expect(flat.motor.vx).toBe(0)
  })

  it('still leaves the ground at a ledge with nothing below, keeping coyote time', () => {
    const world = makePlatformerWorld(0, ON_FLOOR)
    world.addSolid({ x: -2, y: -0.5, width: 4, height: 1 })
    world.run(2)
    let airborneAt = -1

    world.hold('right')
    world.run(40, (frame) => {
      if (airborneAt < 0 && !world.motor.grounded) airborneAt = frame
    })

    expect(airborneAt).toBeGreaterThan(0)
    expect(world.motor.entity.position.y).toBeLessThan(0)
  })
})

/** A floor at y = 0 and a 4×0.5 one-way platform whose top is y = 2, above the motor. */
function ledgeLevel(): PlatformerWorld {
  const world = makePlatformerWorld(0, ON_FLOOR)
  world.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
  world.addSolid({ x: 0, y: 1.75, width: 4, height: 0.5, oneWay: true })
  world.run(2)
  return world
}

describe('PlatformerMotor and one-way Solids (issue #286)', () => {
  it('jumps up through it from below and lands on top', () => {
    const world = ledgeLevel()

    world.hold('jump')
    world.run(60)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBeCloseTo(2 + ON_FLOOR, 3)
  })

  it('drops through it on down + jump and lands on the floor below', () => {
    const world = ledgeLevel()
    world.hold('jump')
    world.run(60)
    world.release('jump')
    world.hold('down')
    world.run(2)

    world.hold('jump')
    world.run(1)
    expect(world.motor.grounded).toBe(false)
    expect(world.motor.vy).toBeLessThan(0)
    world.run(60)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 3)
  })

})

describe('PlatformerMotor dropping through one-way Solids (issue #286)', () => {
  it('jumps on down + jump when the ground under it is not all one-way', () => {
    const world = ledgeLevel()
    world.hold('down', 'jump')
    world.run(1)

    expect(world.motor.vy).toBeGreaterThan(0)
    expect(world.motor.entity.position.y).toBeGreaterThan(ON_FLOOR)
  })

  it('lands on it again after a drop when something bounces it back above', () => {
    const world = ledgeLevel()
    world.hold('jump')
    world.run(60)
    world.release('jump')
    world.hold('down', 'jump')
    world.run(6)
    world.release('down', 'jump')
    world.motor.vy = 12

    world.run(90)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBeCloseTo(2 + ON_FLOOR, 3)
  })

  it('drops through a one-way ramp while it walks down the ramp', () => {
    const world = makePlatformerWorld(8, 2 + ON_FLOOR)
    world.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
    world.addSolid({ x: 4, y: 1, width: 4, height: 2, points: RAMP_UP_RIGHT, oneWay: true })
    world.addSolid({ x: 9, y: 1.75, width: 6, height: 0.5, oneWay: true })
    world.run(2)
    world.hold('left')
    for (let frame = 0; frame < 120 && world.motor.entity.position.x > 4.5; frame++) world.run(1)
    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBeGreaterThan(1 + ON_FLOOR)
    let landedAt = Number.NaN

    world.hold('down', 'jump')
    world.run(60, () => {
      if (Number.isNaN(landedAt) && world.motor.grounded) landedAt = world.motor.entity.position.y
    })

    expect(landedAt).toBeCloseTo(ON_FLOOR, 3)
  })
})

describe('PlatformerMotor walking into one-way Solids (issue #286)', () => {
  it('walks through its side, and up a one-way ramp onto a one-way ledge', () => {
    const side = makePlatformerWorld(-4, ON_FLOOR)
    side.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
    side.addSolid({ x: 0, y: 0.6, width: 4, height: 0.5, oneWay: true })
    const ramp = rampLevel({ oneWay: true })

    holdFor(side, 'right', 60)

    expect(side.motor.entity.position.x).toBeGreaterThan(3)
    expect(side.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 3)
    expect(holdFor(ramp, 'right', 70)).toBe(true)
    expect(ramp.motor.entity.position.y).toBeCloseTo(2 + ON_FLOOR, 3)
  })
})
