import { describe, expect, it } from 'vitest'
import { Component } from './component'
import type { CollisionBody } from './collision-shape'
import { Solid } from './components/solid'
import { Entity } from './entity'
import type { Game } from './game'
import { GameTime } from './game-time'
import { isSolidRiderProvider, moveSolid } from './solid-move'
import type { SolidBodyOptions } from './solid-slope'

/** A unit-square body that moving Solids carry and push, the way a character motor opts in. */
class TestRider extends Component {
  static override componentName = 'TestRider'
  readonly passThrough = new Set<Solid>()
  /** False takes it out of every move, the way a motor that rides nothing would. */
  rides = true
  /** How many times a move asked it for its body. */
  asked = 0

  getSolidRider(): SolidBodyOptions | null {
    this.asked++
    if (!this.rides) return null
    return { entity: this.entity, body: (): CollisionBody => this.body(), passThrough: this.passThrough }
  }

  private body(): CollisionBody {
    return { x: this.entity.position.x, y: this.entity.position.y, width: 1, height: 1, shape: 'rectangle' }
  }
}

interface World {
  spawn(name: string, x: number, y: number): Entity
  solid(x: number, y: number, size: { width: number; height: number; oneWay?: boolean }): Solid
  rider(name: string, x: number, y: number): TestRider
}

function makeWorld(): World {
  const entities: Entity[] = []
  const game = { entities, projection: null, applyParamOverrides: () => {}, time: new GameTime() } as unknown as Game
  const spawn = (name: string, x: number, y: number): Entity => {
    const entity = new Entity(game, name)
    entity.position.set(x, y, 0)
    entities.push(entity)
    return entity
  }
  return {
    spawn,
    solid: (x, y, size) => spawn('Solid', x, y).add(Solid, { oneWay: false, ...size }),
    rider: (name, x, y) => spawn(name, x, y).add(TestRider),
  }
}

/** A 4×0.5 platform whose top is at y = 0.25, and a rider standing on it (center 0.75). */
function platformWithRider(oneWay = false) {
  const world = makeWorld()
  const platform = world.solid(0, 0, { width: 4, height: 0.5, oneWay })
  const rider = world.rider('Rider', 0, 0.75)
  return { world, platform, rider, at: rider.entity.position }
}

describe('moveSolid carries (issue #315)', () => {
  it('recognizes a component that opts in as a rider', () => {
    expect(isSolidRiderProvider(new TestRider())).toBe(true)
    expect(isSolidRiderProvider(new Solid())).toBe(false)
    expect(isSolidRiderProvider(null)).toBe(false)
  })

  it('moves the Solid by the displacement, x then y', () => {
    const { platform } = platformWithRider()
    moveSolid(platform, 0.5, -0.25)
    expect(platform.entity.position.x).toBe(0.5)
    expect(platform.entity.position.y).toBe(-0.25)
  })

  it('carries a body standing on it sideways, up and down', () => {
    const { platform, at } = platformWithRider()

    moveSolid(platform, 0.3, 0)
    expect(at.x).toBeCloseTo(0.3, 9)
    expect(at.y).toBeCloseTo(0.75, 9)

    moveSolid(platform, 0, 0.2)
    expect(at.y).toBeCloseTo(0.95, 5)

    moveSolid(platform, -0.1, -0.4)
    expect(at.x).toBeCloseTo(0.2, 9)
    expect(at.y).toBeCloseTo(0.55, 5)
  })

  it('does not carry a body in the air above it, nor one beside it', () => {
    const { world, platform, at } = platformWithRider()
    at.y = 1
    const beside = world.rider('Beside', 3, 0).entity.position

    moveSolid(platform, 0.3, -0.2)

    expect(at.x).toBe(0)
    expect(at.y).toBe(1)
    expect(beside.x).toBe(3)
  })

})

describe('moveSolid pushes and squashes (issue #315)', () => {
  it('pushes a body it runs into out of its way, flush against it', () => {
    const world = makeWorld()
    const wall = world.solid(0, 0, { width: 1, height: 2 })
    const body = world.rider('Body', 1.05, 0).entity.position

    moveSolid(wall, 0.2, 0)

    expect(body.x).toBeCloseTo(1.2, 5)
  })

  it('pushes a body it rises into up onto its top, and one it comes down onto down', () => {
    const world = makeWorld()
    const block = world.solid(0, 0, { width: 2, height: 1 })
    const above = world.rider('Above', 0, 1.05).entity.position
    const below = world.rider('Below', 0, -1.05).entity.position

    moveSolid(block, 0, 0.1)
    expect(above.y).toBeCloseTo(1.1, 5)
    expect(below.y).toBe(-1.05)

    moveSolid(block, 0, -0.2)
    expect(below.y).toBeCloseTo(-1.1, 5)
  })

  it('squashes a body it pushes into another Solid, and reports it', () => {
    const world = makeWorld()
    const mover = world.solid(0, 0, { width: 1, height: 2 })
    world.solid(2.1, 0, { width: 1, height: 2 })
    const body = world.rider('Body', 1.05, 0)

    expect(moveSolid(mover, 0.05, 0)).toEqual([])
    expect(moveSolid(mover, 0.2, 0)).toEqual([body.entity])
    // Stopped by the wall, inside the mover.
    expect(body.entity.position.x).toBeCloseTo(1.1, 5)
  })

  it('squashes a body it carries up into a ceiling', () => {
    const { world, platform, rider } = platformWithRider()
    world.solid(0, 1.75, { width: 4, height: 0.5 })

    expect(moveSolid(platform, 0, 0.3)).toEqual([rider.entity])
    expect(rider.entity.position.y).toBeCloseTo(1, 4)
  })

})

describe('moveSolid leaves some bodies alone (issue #315)', () => {
  it('asks no body anything when it does not move', () => {
    const { platform, rider, at } = platformWithRider()
    expect(moveSolid(platform, 0, 0)).toEqual([])
    expect(moveSolid(platform, Number.NaN, 0)).toEqual([])
    expect(rider.asked).toBe(0)
    expect(platform.entity.position.x).toBe(0)
    expect(at.y).toBe(0.75)
  })

  it('leaves alone a body already inside it, and one passing through it', () => {
    const world = makeWorld()
    const block = world.solid(0, 0, { width: 2, height: 1 })
    const inside = world.rider('Inside', 0.5, 0).entity.position
    const dropping = world.rider('Dropping', 1.55, 0)
    dropping.passThrough.add(block)

    expect(moveSolid(block, 0.3, 0)).toEqual([])
    expect(inside.x).toBe(0.5)
    expect(dropping.entity.position.x).toBe(1.55)
  })

  it('leaves alone a body that rides nothing right now', () => {
    const { platform, rider, at } = platformWithRider()
    rider.rides = false
    moveSolid(platform, 0.3, 0.2)
    expect(at.x).toBe(0)
    expect(at.y).toBe(0.75)
  })

})

describe('moveSolid with a one-way Solid (issue #315)', () => {
  it('carries a body on a one-way Solid, and lifts one it rises into from above', () => {
    const { world, platform, at } = platformWithRider(true)
    const falling = world.rider('Falling', 1.5, 0.8).entity.position

    moveSolid(platform, 0.2, 0)
    expect(at.x).toBeCloseTo(0.2, 9)
    moveSolid(platform, 0, 0.1)
    expect(at.y).toBeCloseTo(0.85, 5)
    expect(falling.y).toBeCloseTo(0.85, 5)
    moveSolid(platform, 0, -0.3)
    expect(at.y).toBeCloseTo(0.55, 5)
    expect(falling.y).toBeCloseTo(0.55, 5)
  })

  it('passes a one-way Solid through a body sideways and coming down, and squashes nothing', () => {
    const world = makeWorld()
    const ledge = world.solid(0, 0, { width: 2, height: 0.5, oneWay: true })
    const beside = world.rider('Beside', 1.55, 0).entity.position
    const below = world.rider('Below', 0, -0.8).entity.position

    expect(moveSolid(ledge, 0.2, -0.2)).toEqual([])
    expect(beside.x).toBe(1.55)
    expect(below.y).toBe(-0.8)

    const { world: lift, platform, rider } = platformWithRider(true)
    lift.solid(0, 1.75, { width: 4, height: 0.5 })
    expect(moveSolid(platform, 0, 0.3)).toEqual([])
    expect(rider.entity.position.y).toBeCloseTo(1, 4)
  })

})

describe('moveSolid against walls, on every run (issue #315)', () => {
  it('stops a carried body at a wall, and lets it lose its footing as the Solid moves on', () => {
    const { world, platform, at } = platformWithRider()
    world.solid(1.25, 1.5, { width: 0.5, height: 2 })

    moveSolid(platform, 0.6, 0)
    expect(at.x).toBeCloseTo(0.5, 3)
    expect(at.x).toBeLessThanOrEqual(0.5)
  })

  it('carries the same way on every run: the moves are a function of the positions alone', () => {
    const trace = (): number[] => {
      const { platform, at } = platformWithRider()
      const positions: number[] = []
      for (let step = 0; step < 120; step++) {
        moveSolid(platform, Math.sin(step / 7) / 30, Math.cos(step / 11) / 40)
        positions.push(at.x, at.y)
      }
      return positions
    }
    expect(trace()).toEqual(trace())
  })
})
