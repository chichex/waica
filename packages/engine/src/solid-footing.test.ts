import { describe, expect, it } from 'vitest'
import type { CollisionBody, CollisionPoint } from './collision-shape'
import { Solid } from './components/solid'
import { Entity } from './entity'
import type { Game } from './game'
import { resolveSolidAxis } from './solid-axis'
import { solidFooting, solidsOverlapping } from './solid-footing'
import { walkSolidSlopes } from './solid-slope'

/** A right triangle rising to the right, normalized, counterclockwise. */
const RAMP: CollisionPoint[] = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
]
/** A box whose bottom corners are cut up to a point under its center. */
const POINTED: CollisionPoint[] = [
  [-0.5, 0.5],
  [-0.5, 0],
  [0, -0.5],
  [0.5, 0],
  [0.5, 0.5],
]

function makeGame(): { game: Game; entities: Entity[] } {
  const entities: Entity[] = []
  return { game: { entities, applyParamOverrides: () => {} } as unknown as Game, entities }
}

function solidAt(game: Game, [x, y]: [number, number], props: Partial<Solid>): Solid {
  const entity = new Entity(game, 'Solid')
  entity.position.set(x, y, 0)
  game.entities.push(entity)
  return entity.add(Solid, props)
}

const box = (x: number, y: number): CollisionBody => ({ x, y, width: 1, height: 1, shape: 'rectangle' })
const pointed = (x: number, y: number): CollisionBody => ({ x, y, width: 1, height: 1, shape: 'polygon', points: POINTED })

/** A floor whose top is y = 0 from x = -4 to 4, a 4×2 ramp up from x = 4 and a plateau whose top is y = 2 from x = 8. */
function level() {
  const { game } = makeGame()
  const floor = solidAt(game, [0, -0.5], { width: 8, height: 1 })
  const ramp = solidAt(game, [6, 1], { width: 4, height: 2, shape: 'polygon', points: RAMP })
  const plateau = solidAt(game, [10, 1], { width: 4, height: 2 })
  return { game, floor, ramp, plateau }
}

describe('solidFooting (issue #342)', () => {
  it('reads level ground under both corners of a box on a floor', () => {
    const { floor } = level()

    expect(solidFooting(box(0, 0.5), [floor])).toEqual({ slopes: [0, 0], onCorner: false, overhangs: false })
  })

  it('reads a ledge edge holding up a box past it', () => {
    const { floor } = level()

    expect(solidFooting(box(-4.3, 0.5), [floor])).toEqual({ slopes: [0], onCorner: true, overhangs: true })
  })

  it('reads the slope a box rests its corner on', () => {
    const { ramp } = level()
    // The right corner, at x = 5.5, rests on the ramp's surface at y = 0.75.
    const footing = solidFooting(box(5, 1.25), [ramp])

    expect(footing.slopes).toEqual([0.5])
    expect(footing.onCorner).toBe(false)
    expect(footing.overhangs).toBe(true)
  })

  it('reads the slope a pointed underside rests its point on', () => {
    const { ramp } = level()

    expect(solidFooting(pointed(6, 1.5), [ramp])).toEqual({ slopes: [0.5], onCorner: false, overhangs: false })
  })

})

describe('solidFooting at joints, sides and windings (issue #342)', () => {
  it('reads both surfaces at the joint of a ramp and a plateau', () => {
    const { ramp, plateau } = level()

    expect([...solidFooting(pointed(8, 2.5), [ramp, plateau]).slopes].sort()).toEqual([0, 0.5])
  })

  it('reads a corner holding up the side of a pointed underside', () => {
    const { floor } = level()
    // The point is past the floor's right edge; the left side rests on its corner (4, 0).
    const footing = solidFooting(pointed(4.25, 0.25), [floor])

    expect(footing.onCorner).toBe(true)
    expect(footing.slopes).toEqual([])
  })

  it('reads a Solid the same whichever way its outline winds', () => {
    const { game } = makeGame()
    const clockwise = solidAt(game, [6, 1], { width: 4, height: 2, shape: 'polygon', points: [...RAMP].reverse() })

    expect(solidFooting(box(5, 1.25), [clockwise]).slopes).toEqual([0.5])
  })

  it('reads a steep surface by its rise over run', () => {
    const { game } = makeGame()
    const wedge = solidAt(game, [3, 1.5], { width: 2, height: 3, shape: 'polygon', points: RAMP })
    // The right corner, at x = 3, rests on the wedge's surface at y = 1.5.

    expect(solidFooting(box(2.5, 2), [wedge]).slopes).toEqual([1.5])
  })
})

describe('solidsOverlapping (issue #342)', () => {
  it('returns the Solids a body put there would be inside of', () => {
    const { floor, ramp, plateau } = level()

    expect(solidsOverlapping(box(5, 1), [floor, ramp, plateau])).toEqual([ramp])
    expect(solidsOverlapping(box(0, 0.5), [floor, ramp, plateau])).toEqual([])
  })
})

describe('resolveSolidAxis with a body that passes a thin corner (issue #342)', () => {
  it('stops at the corner it passed, not inside it, when another Solid stops it beyond', () => {
    const { game, ramp, plateau } = level()
    const walker = new Entity(game, 'Walker')
    // The point rests on the ramp's surface just below its top; moving right, it
    // passes the ramp's thin top corner between two samples and the plateau stops it.
    walker.position.set(7.9, 0.5 + 1.95, 0)
    const body = (): CollisionBody => pointed(walker.position.x, walker.position.y)
    const contacts: Solid[] = []
    walker.position.x = 8.2

    const blocked = resolveSolidAxis({ entity: walker, axis: 'x', previous: 7.9, body, onContact: (solid) => contacts.push(solid) })

    expect(blocked).toBe(true)
    expect(contacts).toEqual([ramp])
    expect(walker.position.x).toBeCloseTo(7.9, 3)
    expect(solidsOverlapping(body(), [ramp, plateau])).toEqual([])
  })
})

/** A scene of a floor and a wall whose entity list counts how often it is read. */
function countedScene() {
  const { game, entities } = makeGame()
  solidAt(game, [0, -0.5], { width: 30, height: 1 })
  solidAt(game, [6, 1], { width: 1, height: 2 })
  let reads = 0
  Object.defineProperty(game, 'entities', {
    get: () => {
      reads++
      return entities
    },
  })
  const walker = new Entity(game, 'Walker')
  walker.position.set(0, 0.5, 0)
  return { game, walker, reads: () => reads }
}

function walkRight(walker: Entity, run: number, solids?: readonly Solid[]): boolean {
  const previous = walker.position.x
  walker.position.x += run
  return walkSolidSlopes({
    entity: walker,
    previous,
    body: () => box(walker.position.x, walker.position.y),
    maxSlope: 45,
    grounded: true,
    solids,
  })
}

describe('walkSolidSlopes reading the scene (issue #342)', () => {
  it('reads the scene once per walk, though it has no one-way Solid, free or stopped by a wall', () => {
    const scene = countedScene()

    walkRight(scene.walker, 0.15)
    expect(scene.reads()).toBe(1)
    expect(walkRight(scene.walker, 6)).toBe(true)
    expect(scene.reads()).toBe(2)
  })

  it('does not read the scene at all when given its Solids', () => {
    const scene = countedScene()
    const solids = [...scene.game.entities].map((entity) => entity.get(Solid)).filter((solid) => solid !== undefined)
    const before = scene.reads()

    expect(walkRight(scene.walker, 6, solids)).toBe(true)
    expect(scene.reads()).toBe(before)
    expect(scene.walker.position.x).toBeCloseTo(5, 3)
  })
})
