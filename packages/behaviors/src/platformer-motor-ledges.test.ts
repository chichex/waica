import { describe, expect, it } from 'vitest'
import { makePlatformerWorld, type PlatformerWorld } from './test-platformer-world'

// Issue #342: how PlatformerMotor stands on, walks off and lands on ledges,
// pinned before its hitbox stands on slopes with a pointed bottom. Every
// ledge here is a rectangle, so the motor must keep standing on it as the box
// it always was: the whole bottom edge holds it up.

/** The motor's feet rest on y = 0 when its center is here (hitbox height 0.95). */
const ON_FLOOR = 0.475
/** Half the hitbox width: how far past an edge the center goes before the box leaves it. */
const HALF_WIDTH = 0.45

/** A 4-wide block whose top is y = 0 and whose right edge is x = 0, over a pit, the motor at (x, y). */
function ledgeAt(x: number, y = ON_FLOOR): PlatformerWorld {
  const world = makePlatformerWorld(x, y)
  world.addSolid({ x: -2, y: -0.5, width: 4, height: 1 })
  return world
}

describe('PlatformerMotor standing on a ledge edge (issue #342)', () => {
  it.each([0.1, 0.3, 0.44])('stands level with the top %f past the edge', (overhang) => {
    const world = ledgeAt(overhang, ON_FLOOR + 0.5)

    world.run(60)

    expect(world.motor.grounded).toBe(true)
    expect(world.motor.entity.position.x).toBe(overhang)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 4)
  })

  it('falls once the whole box is past the edge', () => {
    const world = ledgeAt(HALF_WIDTH + 0.01, ON_FLOOR + 0.5)

    world.run(60)

    expect(world.motor.grounded).toBe(false)
    expect(world.motor.entity.position.y).toBeLessThan(-1)
  })
})

describe('PlatformerMotor walking off a ledge (issue #342)', () => {
  it('stays on the top until the box clears the edge, then leaves the ground', () => {
    const world = ledgeAt(-1)
    world.run(2)
    let leftAt = Number.NaN
    let lowestOnGround = Infinity

    world.hold('right')
    world.run(40, () => {
      const { grounded, entity } = world.motor
      if (grounded) lowestOnGround = Math.min(lowestOnGround, entity.position.y)
      if (Number.isNaN(leftAt) && !grounded) leftAt = entity.position.x
    })

    expect(lowestOnGround).toBeCloseTo(ON_FLOOR, 4)
    expect(leftAt).toBeGreaterThanOrEqual(HALF_WIDTH)
    expect(leftAt).toBeLessThan(HALF_WIDTH + 0.16)
  })

  it('still jumps within coyote time after it walked off', () => {
    const world = ledgeAt(-1)
    world.run(2)
    world.hold('right')
    for (let frame = 0; frame < 40 && world.motor.grounded; frame++) world.run(1)
    expect(world.motor.grounded).toBe(false)

    world.run(2)
    world.hold('jump')
    world.run(1)

    expect(world.motor.vy).toBeGreaterThan(0)
  })

})

describe('PlatformerMotor walking off a low step (issue #342)', () => {
  it('walks down a step no taller than one move rises only once the box clears it', () => {
    const world = ledgeAt(-1)
    world.addSolid({ x: 4, y: -0.6, width: 8, height: 1 })
    world.run(2)
    let steppedAt = Number.NaN
    let grounded = true

    world.hold('right')
    world.run(30, () => {
      const { entity } = world.motor
      grounded &&= world.motor.grounded
      if (Number.isNaN(steppedAt) && entity.position.y < ON_FLOOR - 0.05) steppedAt = entity.position.x
    })

    expect(grounded).toBe(true)
    expect(steppedAt).toBeGreaterThanOrEqual(HALF_WIDTH)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR - 0.1, 4)
  })
})

describe('PlatformerMotor landing on a corner (issue #342)', () => {
  it.each([0.4, -4.4])('lands level with the top with only %f of it under the box', (x) => {
    const world = ledgeAt(x, 3)
    let landedAt = Number.NaN

    world.run(90, () => {
      if (Number.isNaN(landedAt) && world.motor.grounded) landedAt = world.motor.entity.position.y
    })

    expect(landedAt).toBeCloseTo(ON_FLOOR, 4)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 4)
  })
})

describe('PlatformerMotor at a low wall (issue #342)', () => {
  it('stops with its side against a block lower than half its height', () => {
    const world = makePlatformerWorld(0, ON_FLOOR)
    world.addSolid({ x: 0, y: -0.5, width: 40, height: 1 })
    world.addSolid({ x: 3, y: 0.15, width: 2, height: 0.3 })
    world.run(2)

    world.hold('right')
    world.run(60)

    expect(world.motor.entity.position.x).toBeCloseTo(2 - HALF_WIDTH, 3)
    expect(world.motor.entity.position.y).toBeCloseTo(ON_FLOOR, 4)
  })
})
