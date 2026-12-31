// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module: the WebGPURenderer is the one thing happy-dom
// cannot host.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { authoringDefaults, componentSpaceOf, installArchetype, resetRegistries } from '@waica/engine'
import { runtimeBridgeOf } from '../../engine/src/test-game-3d.js'
import { MovingPlatform, pathPoints, type PathPoint, type PathPoint3D } from './moving-platform'
import { PlatformerMotor } from './platformer-motor'
import { PLAYER_ROLE } from './player-states'
import { disposeWorlds, movingPlatformWorld, platformAt, playerAt } from './test-moving-platform-world'

// Issue #315: a MovingPlatform travels a path of points relative to where it
// starts, back and forth or round a loop, pausing at each point. How it
// carries and pushes the player is in moving-platform-riding.test.ts.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  disposeWorlds()
  vi.unstubAllGlobals()
  resetRegistries()
})

/** A 2×0.5 platform starting at (0, 3) with these MovingPlatform props, and where it is after each step. */
function travel(props: Record<string, unknown>, steps: number, solid: Record<string, unknown> | null = { width: 2, height: 0.5 }) {
  const world = movingPlatformWorld([platformAt('Platform', { at: [0, 3], solid, platform: props })])
  const platform = world.find('Platform')
  const trace: Array<[number, number]> = []
  world.step(steps, () => trace.push([platform.position.x, platform.position.y]))
  /** Where it was after `step` steps (1-based). */
  const at = (step: number): [number, number] => trace[step - 1] ?? [NaN, NaN]
  return { at, trace }
}

const expectAt = ([x, y]: [number, number], expected: [number, number]): void => {
  expect(x).toBeCloseTo(expected[0], 6)
  expect(y).toBeCloseTo(expected[1], 6)
}

describe('MovingPlatform: the component', () => {
  it('works in both spaces and retains the authored XY defaults', () => {
    expect(componentSpaceOf(MovingPlatform)).toBe('both')
    expect(authoringDefaults(MovingPlatform)).toEqual({ path: [[4, 0]], speed: 2, pause: 0, loop: false })
  })

  it('retains the public XY path type while allowing typed XYZ authoring', () => {
    const lift = movingPlatformWorld([]).game.spawn('Lift')
    expectTypeOf(lift.add(MovingPlatform).path).toEqualTypeOf<PathPoint[]>()
    expectTypeOf(lift.get(MovingPlatform)?.path).toEqualTypeOf<PathPoint[] | undefined>()
    const xyz = lift.add(MovingPlatform<PathPoint3D>, { path: [[0, 4, 0]] })
    expectTypeOf(xyz.path).toEqualTypeOf<(PathPoint | PathPoint3D)[]>()
  })

  it('discovers a 2D subclass’s public fields alongside the existing path progress', () => {
    class NamedPlatform extends MovingPlatform {
      caption = 'Demo shuttle'
    }
    const world = movingPlatformWorld([])
    const lift = world.game.spawn('Lift')
    lift.position.set(0, 3, 0)
    lift.add(NamedPlatform)
    const bridge = runtimeBridgeOf(world.game)
    bridge.control({ operation: 'step', frames: 1 })
    expect(bridge.inspect().entities[0]?.components[0]?.state).toMatchObject({
      caption: 'Demo shuttle', originX: 0, originY: 3, target: 1, forward: true, waiting: 0, offset: { y: 0 },
    })
  })

  it('reads a path as its start and one point per entry, a missing or non-numeric coordinate as 0', () => {
    // The inspector shows a broken point the same way (inspector-moving-platform.test.tsx).
    expect(pathPoints([[1, 2], [3], 'x', [Infinity, 0], [0, -1, 9], null])).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 2 },
      { x: 3, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: -1 },
      { x: 0, y: 0 },
    ])
    expect(pathPoints('nope')).toEqual([{ x: 0, y: 0 }])
  })
})

describe('MovingPlatform: the path', () => {
  it('goes to the far point and back the same way, at its speed', () => {
    const { at } = travel({ path: [[2, 0]], speed: 2 }, 150)
    expectAt(at(30), [1, 3])
    expectAt(at(60), [2, 3])
    expectAt(at(90), [1, 3])
    expectAt(at(120), [0, 3])
    expectAt(at(150), [1, 3])
  })

  it('walks every point and turns back at the last one', () => {
    const { at } = travel({ path: [[2, 0], [2, 2]], speed: 2 }, 240)
    expectAt(at(60), [2, 3])
    expectAt(at(120), [2, 5])
    expectAt(at(150), [2, 4])
    expectAt(at(180), [2, 3])
    expectAt(at(240), [0, 3])
  })
})

describe('MovingPlatform: loops, pauses and odd paths', () => {

  it('with loop goes from the last point straight back to its start, and round again', () => {
    const { at } = travel({ path: [[2, 0], [2, 2]], speed: 2, loop: true }, 240)
    expectAt(at(120), [2, 5])
    // The diagonal back is 2√2 long: it is home after 120 + 60√2 steps, and heads right again.
    const [x, y] = at(240)
    expect(y).toBeCloseTo(3, 6)
    expect(x).toBeGreaterThan(1)
    expect(x).toBeLessThan(1.3)
  })

  it('stands at each point it reaches for `pause` seconds', () => {
    const { at } = travel({ path: [[1, 0]], speed: 2, pause: 0.5 }, 120)
    expectAt(at(31), [1, 3])
    expectAt(at(59), [1, 3])
    const [back] = at(75)
    expect(back).toBeLessThan(1)
    expect(back).toBeGreaterThan(0.4)
  })

  it('stays where it is with no path to travel, or no speed', () => {
    expectAt(travel({ path: [] }, 30).at(30), [0, 3])
    expectAt(travel({ path: [[0, 0]] }, 30).at(30), [0, 3])
    expectAt(travel({ path: [[2, 0]], speed: 0 }, 30).at(30), [0, 3])
  })

  it('moves an entity with no Solid too', () => {
    expectAt(travel({ path: [[0, -2]], speed: 2 }, 60, null).at(60), [0, 1])
  })

  it('travels exactly the same way on every run', () => {
    const props = { path: [[3, 1], [-1, 2], [0.5, -0.25]], speed: 3.5, pause: 0.2, loop: true }
    expect(travel(props, 600).trace).toEqual(travel(props, 600).trace)
  })
})

describe('MovingPlatform: standing at a point', () => {
  it('asks no body to ride while it waits at a point, and stands exactly on it', () => {
    installArchetype({ roles: { player: PLAYER_ROLE } })
    const world = movingPlatformWorld([
      platformAt('Platform', { at: [0, 3], solid: { width: 2, height: 0.5 }, platform: { path: [[1, 0]], speed: 2, pause: 0.5 } }),
      playerAt(20, 0),
    ])
    const platform = world.find('Platform')
    world.step(32)
    const asked = vi.spyOn(PlatformerMotor.prototype, 'getSolidRider')
    world.step(26, () => {
      expect(platform.position.x).toBe(1)
      expect(platform.position.y).toBe(3)
    })
    expect(asked).not.toHaveBeenCalled()
    world.step(4)
    expect(asked).toHaveBeenCalled()
    asked.mockRestore()
  })
})
