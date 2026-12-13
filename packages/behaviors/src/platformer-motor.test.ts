import { describe, expect, it } from 'vitest'
import {
  isCameraVelocityProvider,
  SIMULATION_STEP,
  Solid,
  THREE,
  type Entity,
  type Game,
} from '@waica/engine'
import { PlatformerMotor } from './platformer-motor'

interface MotorHarness {
  motor: PlatformerMotor
  addSolid(x: number, y: number, width: number, height: number): void
}

function makeMotor(x = 0, y = 0): MotorHarness {
  const entities: Entity[] = []
  const input = {
    justPressed: () => false,
    held: () => false,
    consume: () => {},
  }
  const game = { entities, input } as unknown as Game
  const motor = new PlatformerMotor()
  const entity = {
    game,
    position: new THREE.Vector3(x, y, 0),
    scale: new THREE.Vector3(1, 1, 1),
  } as unknown as Entity
  motor.entity = entity
  motor.game = game

  return {
    motor,
    addSolid(sx, sy, width, height) {
      const solid = new Solid()
      const solidEntity = {
        game,
        position: new THREE.Vector3(sx, sy, 0),
        scale: new THREE.Vector3(1, 1, 1),
        components: [solid],
        get(Class: unknown) {
          return Class === Solid ? solid : undefined
        },
      } as unknown as Entity
      solid.entity = solidEntity
      solid.game = game
      solid.width = width
      solid.height = height
      entities.push(solidEntity)
    },
  }
}

describe('PlatformerMotor axis collision characterization', () => {
  it('binary-searches horizontal contact until the character is flush', () => {
    const { motor, addSolid } = makeMotor()
    addSolid(1, 0, 0.5, 4)
    motor.vx = 10

    motor.step(0.1)

    expect(motor.entity.position.x).toBeCloseTo(0.3, 3)
    expect(motor.vx).toBe(0)
  })

  it('stops at a thin wall instead of tunneling at the 0.1 second frame clamp', () => {
    const { motor, addSolid } = makeMotor()
    addSolid(1, 0, 0.1, 4)
    motor.vx = 22

    motor.step(0.1)

    expect(motor.entity.position.x).toBeCloseTo(0.5, 3)
    expect(motor.vx).toBe(0)
  })

  it('documents the current spawn-inside-wall pass-through bail', () => {
    // Documented current behavior, not approved behavior: a body already
    // overlapping a Solid keeps its move instead of being teleported out.
    const { motor, addSolid } = makeMotor()
    addSolid(0, 0, 1, 2)
    motor.vx = 1

    motor.step(0.1)

    expect(motor.entity.position.x).toBeCloseTo(0.1)
    expect(motor.vx).toBe(1)
  })

  it('marks downward floor contact grounded and clears vertical speed', () => {
    const { motor, addSolid } = makeMotor(0, 0.5)
    addSolid(0, -1, 10, 1)
    motor.vy = -10

    motor.step(0.1)

    expect(motor.entity.position.y).toBeCloseTo(-0.025, 3)
    expect(motor.vy).toBe(0)
    expect(motor.grounded).toBe(true)
  })

  it('clears an upward ceiling hit without marking the character grounded', () => {
    const { motor, addSolid } = makeMotor(0, -0.5)
    addSolid(0, 1, 10, 1)
    motor.vy = 10

    motor.step(0.1)

    expect(motor.entity.position.y).toBeCloseTo(0.025, 3)
    expect(motor.vy).toBe(0)
    expect(motor.grounded).toBe(false)
  })

  it('documents jump buffering after the same press was consumed elsewhere', () => {
    // Documented current behavior, not approved behavior: tick only consults
    // justPressed, so another consumer spending the press does not suppress it.
    const { motor } = makeMotor()
    motor.grounded = true
    motor.game = {
      ...motor.game,
      input: {
        justPressed: (action: string) => action === 'jump',
        consumed: () => true,
        held: () => false,
      },
    } as unknown as Game

    motor.tick(0.016)

    expect(motor.wantsJump()).toBe(true)
  })
})

describe('PlatformerMotor camera velocity provider', () => {
  it('advertises live two-axis velocity through the provider seam', () => {
    const { motor } = makeMotor()
    motor.vx = 3
    motor.vy = -7

    expect(isCameraVelocityProvider(motor)).toBe(true)
    expect(motor.getCameraVelocity()).toEqual({ vx: 3, vy: -7 })
  })
})

describe('PlatformerMotor feel parity at the Simulation Step (CA-9)', () => {
  it('reaches the tuned 2.217 u apex and is back at take-off height on the 40th step with jump held', () => {
    // The 60 Hz reference feel the archetype was tuned against: default
    // params, grounded, jump triggered, `jump` held for the whole ascent so
    // the jump cut never engages. Stepping the body exactly as the player
    // role does (tick → applyGravity → step) at the fixed step must land on
    // the same numbers a variable 1/60 dt produced before ADR 0014.
    const { motor } = makeMotor()
    ;(motor.game.input as unknown as { held(): boolean }).held = () => true
    motor.grounded = true
    motor.jump()
    const takeoff = motor.entity.position.y

    let apex = takeoff
    let landing: number | null = null
    for (let step = 1; step <= 60 && landing === null; step += 1) {
      motor.tick(SIMULATION_STEP)
      motor.applyGravity(SIMULATION_STEP)
      motor.step(SIMULATION_STEP)
      apex = Math.max(apex, motor.entity.position.y)
      if (motor.entity.position.y <= takeoff) landing = step
    }

    expect(Math.abs(apex - takeoff - 2.217)).toBeLessThanOrEqual(0.001)
    expect(landing).toBe(40)
    expect(40 * SIMULATION_STEP).toBeCloseTo(0.667, 3)
  })
})
