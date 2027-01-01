// @vitest-environment happy-dom
// Contact cases of 3D moving platforms that a float decides: exact contact, a grazed capsule cap, a step of microns.
import { describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import type { SceneEntityJson } from '@waica/engine'
import type { PhysicsFixture } from '../../engine/src/test-physics-3d.js'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { MovingPlatform } from './moving-platform.js'
import { block, box, course, platform, position, state, walker } from './test-moving-platform-3d.js'

use3dTestEnvironment()

// The helpers' shapes: the lift is a 2 x 0.4 x 2 box, the walker a capsule of radius 0.3 and height 1.2.
const HALF_LIFT = 0.2
const HALF_WALKER = 0.6
const RADIUS = 0.3
const round = (value: number): number => Math.round(value * 1e5) / 1e5

interface Progress {
  /** Steps in which the lift did not advance along +x. */
  lost: number
  /** How many of those are the last steps in a row: a lift that never starts again. */
  trailing: number
}

/** Steps the fixture and counts the steps in which the lift stood still. `each` runs after every step. */
function pushAlongX(fixture: PhysicsFixture, steps: number, each: () => void = () => {}): Progress {
  const lift = position(fixture, 'Lift')
  let last = lift.x
  const progress = { lost: 0, trailing: 0 }
  for (let step = 0; step < steps; step++) {
    fixture.step(1)
    if (lift.x - last < 1e-6) {
      progress.lost++
      progress.trailing++
    } else progress.trailing = 0
    last = lift.x
    each()
  }
  return progress
}

const longFloor = block('Floor', [10, -0.5, 0], [40, 1, 4])

describe('a lift whose lower edge grazes the rounded top of a capsule', () => {
  // The upper cap of a walker standing on the floor is centred at y = 0.92. `above` is how far over that
  // centre the lift's bottom edge passes: 0 would hit the cylinder, 0.3 would miss the capsule.
  const graze = (above: number, speed: number) => course([
    platform({ path: [[30, 0, 0]], speed }, [-1.42, 0.92 + above + HALF_LIFT, 0]), walker([0, 0.62, 0]), longFloor,
  ])

  it('pushes the character whatever the length of the floor under it', async () => {
    // moving-platform-3d-push.test.ts:38-48 passes with block('Floor', [0, -0.5, 0], [6, 1, 4]).
    const fixture = await course([
      platform({ path: [[2, 0, 0]], speed: 12 }, [-1.42, 1.32, 0]), walker([0, 0.62, 0]), block('Floor', [0, -0.5, 0], [12, 1, 4]),
    ])
    fixture.step(3)
    expect(position(fixture, 'Lift').x).toBeCloseTo(-0.82, 4)
    expect(position(fixture, 'Walker').x).toBeGreaterThan(0.2)
  })

  it('never jams for good against a character that has the whole floor to be pushed along', async () => {
    const jammed: string[] = []
    for (const speed of [12, 6, 3, 1]) {
      for (let tenth = 1; tenth <= 14; tenth++) {
        const above = tenth * 0.02
        const fixture = await graze(above, speed)
        const { trailing } = pushAlongX(fixture, 60)
        if (trailing >= 10) jammed.push(`speed ${speed}, edge ${above.toFixed(2)} over the cap centre: still for the last ${trailing} of 60 steps, walker at x=${round(position(fixture, 'Walker').x)}`)
      }
    }
    expect(jammed).toEqual([])
  })

  it('does not wait a single step while the character has room', async () => {
    const stuttered: string[] = []
    for (const speed of [6, 3]) {
      for (let tenth = 1; tenth <= 14; tenth++) {
        const above = tenth * 0.02
        const { lost } = pushAlongX(await graze(above, speed), 60)
        if (lost > 0) stuttered.push(`speed ${speed}, edge ${above.toFixed(2)}: ${lost}/60 steps lost`)
      }
    }
    expect(stuttered).toEqual([])
  })

})

/** A fixed slab whose top face rises toward +x at `degrees`, starting on the floor at x = 1. */
function ramp(degrees: number): SceneEntityJson {
  const angle = degrees * Math.PI / 180
  const x = 1 + 4 * Math.cos(angle) + 0.5 * Math.sin(angle)
  const y = 4 * Math.sin(angle) - 0.5 * Math.cos(angle)
  return { name: 'Ramp', position: [x, y, 0], rotation: [0, 0, degrees], components: [{ type: 'Collider', props: { size: [8, 1, 8], friction: 0 } }] }
}

describe('a lift that pushes a character into the foot of a ramp it can walk up', () => {
  const towardRamp = (degrees: number, speed: number) => course([
    platform({ path: [[6, 0, 0]], speed }, [-1.35, 0.6, 0]), walker([0, 0.62, 0]), block('Floor', [0, -0.5, 0], [12, 1, 4]), ramp(degrees),
  ])
  // Enough steps for the lift's face to travel 2.4 units: 1.05 to the ramp's foot and on up it.
  const stepsFor = (speed: number): number => Math.round(2.4 / (speed / 60))
  /** How far the capsule is from the ramp's face and from the floor: negative is inside one of them. */
  const clearance = (fixture: PhysicsFixture, degrees: number): number => {
    const angle = degrees * Math.PI / 180
    const { x, y } = position(fixture, 'Walker')
    return Math.min(-Math.sin(angle) * (x - 1) + Math.cos(angle) * (y - RADIUS) - RADIUS, y - HALF_WALKER)
  }

  it('pushes the character up every walkable ramp without jamming', async () => {
    const jammed: string[] = []
    for (const speed of [6, 2]) {
      for (const degrees of [10, 20, 30, 40, 44]) {
        const fixture = await towardRamp(degrees, speed)
        let worst = Infinity
        const { trailing } = pushAlongX(fixture, stepsFor(speed), () => { worst = Math.min(worst, clearance(fixture, degrees)) })
        const { x, y } = position(fixture, 'Walker')
        expect(worst, `inside the ramp or floor at ${degrees} degrees, speed ${speed}`).toBeGreaterThan(-1e-3)
        if (trailing >= 10) jammed.push(`speed ${speed}, ramp ${degrees} degrees: still for the last ${trailing} steps, walker at (${round(x)}, ${round(y)})`)
        else expect(y, `did not climb the ${degrees} degree ramp at speed ${speed}`).toBeGreaterThan(0.75)
      }
    }
    expect(jammed).toEqual([])
  })

  it('waits, as it should, at a 60 degree ramp the character cannot walk up', async () => {
    const fixture = await towardRamp(60, 6)
    let worst = Infinity
    const { trailing } = pushAlongX(fixture, 40, () => { worst = Math.min(worst, clearance(fixture, 60)) })
    expect(trailing).toBeGreaterThan(20)
    expect(worst).toBeGreaterThan(-1e-3)
  })
})

describe('a lift that comes down on a character standing on the floor', () => {
  /** The deepest the lift's bottom went into the top of the walker in 120 steps; `gap` is the space between them at the start. */
  async function deepest(speed: number, gap: number): Promise<number> {
    const fixture = await course([
      platform({ path: [[0, -3, 0]], speed }, [0, 0.62 + HALF_WALKER + gap + HALF_LIFT, 0]), walker([0, 0.62, 0]), block('Floor', [0, -0.5, 0], [4, 1, 4]),
    ])
    let worst = 0
    for (let step = 0; step < 120; step++) {
      fixture.step(1)
      worst = Math.max(worst, position(fixture, 'Walker').y + HALF_WALKER - (position(fixture, 'Lift').y - HALF_LIFT))
    }
    return worst
  }

  it('waits above the character when its first contact falls inside a step', async () => {
    const sunk: string[] = []
    for (const speed of [0.25, 0.6, 1, 3, 12]) {
      for (const gap of [0.001, 0.005, 0.013, 0.0201, 0.047, 0.123]) {
        const depth = await deepest(speed, gap)
        if (depth > 1e-3) sunk.push(`speed ${speed}, gap ${gap}: ${round(depth)} into the character`)
      }
    }
    expect(sunk).toEqual([])
  })

  it('waits above the character when a step ends exactly in contact with it', async () => {
    const sunk: string[] = []
    // speed / 60 is the travel of a step: 0.01 at 0.6, 0.02 at 1.2, 0.04 at 2.4, 0.05 at 3, 0.1 at 6, 0.2 at 12.
    for (const [speed, gap] of [[0.6, 0.02], [0.6, 0.05], [1.2, 0.98], [2.4, 0.4], [3, 0.05], [6, 0.3], [12, 0.4]] as const) {
      const depth = await deepest(speed, gap)
      if (depth > 1e-3) sunk.push(`speed ${speed}, gap ${gap}: ${round(depth)} into the character`)
    }
    expect(sunk).toEqual([])
  })
})

describe('a step whose vertical travel is a few hundredths of a millimetre', () => {
  it('a lift that rises 0.00004 a step stops when a ceiling keeps its passenger from rising', async () => {
    // 0.04 up over 4 across at speed 0.25: the path of the finding.
    const ceiling = 0.82 + HALF_WALKER + 0.0005
    const fixture = await course([
      platform({ path: [[4, 0.04, 0]], speed: 0.25 }), walker([0, 0.82, 0]), block('Ceiling', [2, ceiling + 0.1, 0], [12, 0.2, 4]),
    ])
    let head = -Infinity
    let feet = Infinity
    for (let step = 0; step < 960; step++) {
      fixture.step(1)
      head = Math.max(head, position(fixture, 'Walker').y + HALF_WALKER - ceiling)
      feet = Math.min(feet, position(fixture, 'Walker').y - HALF_WALKER - (position(fixture, 'Lift').y + HALF_LIFT))
    }
    expect({ headIntoCeiling: round(Math.max(0, head)), deckIntoFeet: round(Math.max(0, -feet)) }).toEqual({ headIntoCeiling: 0, deckIntoFeet: 0 })
    expect(position(fixture, 'Lift').x).toBeLessThan(0.2)
  })

  it('a lift that sinks 0.00004 a step stops over a character standing on the floor', async () => {
    const fixture = await course([
      platform({ path: [[4, -0.04, 0]], speed: 0.25 }, [-1, 0.62 + HALF_WALKER + 0.001 + HALF_LIFT, 0]), walker([0, 0.62, 0]), block('Floor', [0, -0.5, 0], [12, 1, 4]),
    ])
    let depth = 0
    for (let step = 0; step < 960; step++) {
      fixture.step(1)
      depth = Math.max(depth, position(fixture, 'Walker').y + HALF_WALKER - (position(fixture, 'Lift').y - HALF_LIFT))
    }
    expect(round(depth)).toBeLessThan(1e-3)
  })
})

describe('the path a platform was created with', () => {
  it('follows the points a script wrote into the path the platform was created with', async () => {
    const fixture = await course([platform({ speed: 6 })])
    const motion = defined(defined(fixture.game.find('Lift')).get(MovingPlatform)) as unknown as { path: number[][] }
    motion.path[0] = [0, 4, 0]
    fixture.step(10)
    expect(position(fixture, 'Lift').toArray().map(round)).toEqual([0, 1, 0])
    expect(state(fixture)).toMatchObject({ path: [[0, 4, 0]] })
  })

  it('follows a point a script changed in place', async () => {
    const fixture = await course([platform({ speed: 6 })])
    const motion = defined(defined(fixture.game.find('Lift')).get(MovingPlatform)) as unknown as { path: number[][] }
    defined(motion.path[0])[0] = 6
    fixture.step(55)
    // Past the 4 units of the path it was created with.
    expect(position(fixture, 'Lift').x).toBeCloseTo(5.5, 3)
  })
})

/** Whether the lift moved along +x in every one of the last `steps` steps. */
function stillAdvancing(fixture: PhysicsFixture, steps: number): boolean {
  let last = position(fixture, 'Lift').x
  for (let step = 0; step < steps; step++) {
    fixture.step(1)
    if (position(fixture, 'Lift').x - last < 1e-6) return false
    last = position(fixture, 'Lift').x
  }
  return true
}

describe('a lift that something beside it could hold', () => {
  it('slides on under a rider that a wall holds sideways, on a path that rises a little', async () => {
    const jammed: string[] = []
    for (const speed of [0.25, 1]) {
      for (const wallX of [0.85, 0.9185, 0.987]) {
        const fixture = await course([platform({ path: [[4, 0.04, 0]], speed }), walker([0, 0.82, 0]), block('Wall', [wallX, 0.95, 0], [0.5, 1, 4])])
        fixture.step(Math.round(1.8 / (speed / 60)) - 30)
        if (!stillAdvancing(fixture, 30)) jammed.push(`speed ${speed}, wall at ${wallX}`)
      }
    }
    expect(jammed).toEqual([])
  })

  it('pushes a dynamic box that rests on the floor instead of stopping a hair short of it', async () => {
    const fixture = await course([
      platform({ path: [[40, 0, 0]], speed: 0.5 }, [-1.1791, 0.3, 0]), box('Box', [0.37, 0.3, 0]), block('Floor', [0, -0.5, 0], [80, 1, 8]),
    ])
    fixture.step(150)
    expect(stillAdvancing(fixture, 30)).toBe(true)
    expect(position(fixture, 'Box').x).toBeGreaterThan(0.9)
  })
})
