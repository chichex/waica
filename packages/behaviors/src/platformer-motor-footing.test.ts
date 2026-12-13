import { describe, expect, it } from 'vitest'
import {
  makePlatformerWorld,
  RAMP_UP_LEFT,
  RAMP_UP_RIGHT,
  type PlatformerWorld,
} from './test-platformer-world'

/** The motor's feet rest on y = 0 when its center is here (hitbox height 0.95). */
const ON_FLOOR = 0.475

/** A floor at y = 0, a 4×2 ramp (about 26.6°) up from x = 2 to a plateau whose top is y = 2 from x = 6 to 12. */
function rampLevel(x: number, y: number, ramp: { oneWay?: boolean } = {}): PlatformerWorld {
  const world = makePlatformerWorld(x, y)
  world.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
  world.addSolid({ x: 4, y: 1, width: 4, height: 2, points: RAMP_UP_RIGHT, ...ramp })
  world.addSolid({ x: 9, y: 1.75, width: 6, height: 0.5, ...ramp })
  return world
}

/** The height of rampLevel's ground under x. */
function rampSurface(x: number): number {
  return Math.min(Math.max((x - 2) / 2, 0), 2)
}

/** How far the motor's feet, under its center, are above rampLevel's ground there. */
function feetAboveRamp(world: PlatformerWorld): number {
  const { x, y } = world.motor.entity.position
  return y - ON_FLOOR - rampSurface(x)
}

describe('PlatformerMotor standing on a slope with its center (issue #342)', () => {
  it('walks up the ramp and back down with its feet on the surface under its center the whole way', () => {
    const world = rampLevel(0, ON_FLOOR)
    world.run(2)
    let farthest = 0
    let grounded = true
    const track = (): void => {
      farthest = Math.max(farthest, Math.abs(feetAboveRamp(world)))
      grounded &&= world.motor.grounded
    }

    world.hold('right')
    world.run(60, track)
    world.release('right')
    world.run(20, track)
    world.hold('left')
    world.run(90, track)

    expect(grounded).toBe(true)
    expect(farthest).toBeLessThan(1e-3)
    expect(world.motor.entity.position.x).toBeLessThan(0)
  })
})

describe('PlatformerMotor landing on a slope with its center (issue #342)', () => {
  it.each([3, 4, 5.5])('lands on the ramp at x = %f with its feet on the surface and stands there', (x) => {
    const world = rampLevel(x, 4)

    world.run(90)
    const landedAt = world.motor.entity.position.x
    world.run(120)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.x).toBe(landedAt)
    expect(Math.abs(feetAboveRamp(world))).toBeLessThan(1e-3)
  })

  it('stands on a ramp falling to the right with its center too', () => {
    const world = makePlatformerWorld(4, 4)
    world.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
    world.addSolid({ x: 4, y: 1, width: 4, height: 2, points: RAMP_UP_LEFT })

    world.run(90)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y - ON_FLOOR).toBeCloseTo(1, 3)
  })

  it('stands on a one-way ramp with its center too, and still drops through it', () => {
    const world = rampLevel(4, 4, { oneWay: true })
    world.run(90)
    expect(world.motor.entity.position.y - ON_FLOOR).toBeCloseTo(1, 3)

    world.hold('down', 'jump')
    world.run(60)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 3)
  })

  it('jumps off the ramp and lands back on the floor as a box', () => {
    const world = rampLevel(4, 4)
    world.run(90)
    world.hold('left', 'jump')
    world.run(90)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 4)
  })
})

/** A floor at y = 0 and a 2-wide, 3-tall wedge (about 56.3°) rising to the right from x = 2. */
function steepLevel(x: number, y: number, maxSlope = 45): PlatformerWorld {
  const world = makePlatformerWorld(x, y)
  world.motor.maxSlope = maxSlope
  world.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
  world.addSolid({ x: 3, y: 1.5, width: 2, height: 3, points: RAMP_UP_RIGHT })
  return world
}

describe('PlatformerMotor on a slope steeper than maxSlope (issue #342)', () => {
  it('slides down it to the floor at its foot, never on the ground on the way', () => {
    const world = steepLevel(3.5, 5)
    let groundedOnSlope = false
    let fastest = 0

    world.run(120, () => {
      const { x, y } = world.motor.entity.position
      if (world.motor.grounded && y > ON_FLOOR + 0.01) groundedOnSlope = true
      if (x < 4) fastest = Math.max(fastest, Math.hypot(world.motor.vx, world.motor.vy))
    })

    expect(groundedOnSlope).toBe(false)
    expect(fastest).toBeGreaterThan(5)
    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 4)
    expect(world.motor.entity.position.x).toBeLessThan(2 - 0.45)
  })

  it('speeds up as it slides, its corner on the surface', () => {
    const world = steepLevel(3.5, 5)
    /** How far the box's right corner, the one it rests on the wedge with, is above the wedge's surface y = 1.5 (x - 2). */
    const cornerAbove = (): number => {
      const { x, y } = world.motor.entity.position
      return y - ON_FLOOR - 1.5 * (x + 0.45 - 2)
    }
    const speeds: number[] = []
    let offSurface = 0

    world.run(60, () => {
      const touching = speeds.length > 0 || Math.abs(cornerAbove()) < 1e-3
      if (!touching || world.motor.entity.position.y < ON_FLOOR + 0.05) return
      speeds.push(Math.hypot(world.motor.vx, world.motor.vy))
      offSurface = Math.max(offSurface, Math.abs(cornerAbove()))
    })

    expect(speeds.length).toBeGreaterThan(3)
    expect(speeds.every((speed, index) => index === 0 || speed > (speeds[index - 1] ?? 0))).toBe(true)
    expect(offSurface).toBeLessThan(1e-3)
  })

})

describe('PlatformerMotor sliding down a steep slope (issue #342)', () => {
  it('cannot jump off it', () => {
    const world = steepLevel(3.5, 5)
    for (let frame = 0; frame < 120 && world.motor.entity.position.y > 2.5 + ON_FLOOR; frame++) world.run(1)
    world.hold('jump')
    let roseOnSlope = false

    world.run(20, () => {
      if (world.motor.entity.position.y > ON_FLOOR + 0.05) roseOnSlope ||= world.motor.vy > 0
    })

    expect(roseOnSlope).toBe(false)
  })

  it('stands on the same surface when maxSlope makes it walkable', () => {
    const world = steepLevel(3.5, 5, 57)

    world.run(120)
    const standing = world.motor.entity.position.x
    world.run(60)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.x).toBe(standing)
    expect(standing).toBeGreaterThan(2.5)
  })

})

describe('PlatformerMotor at the edges of the steep-slope rule (issue #342)', () => {
  it('slides down any slope when maxSlope is 0', () => {
    const world = rampLevel(4, 4)
    world.motor.maxSlope = 0

    world.run(180)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 4)
    expect(world.motor.entity.position.x).toBeLessThan(2 - 0.45)
  })

  it('stays wedged where two steep slopes meet, on the ground', () => {
    const world = makePlatformerWorld(0, 3)
    world.addSolid({ x: -1, y: 1.5, width: 2, height: 3, points: RAMP_UP_LEFT })
    world.addSolid({ x: 1, y: 1.5, width: 2, height: 3, points: RAMP_UP_RIGHT })

    world.run(60)
    const wedged = world.motor.entity.position.y
    world.run(60)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.y).toBe(wedged)
    expect(world.motor.entity.position.x).toBeCloseTo(0, 6)
  })
})
