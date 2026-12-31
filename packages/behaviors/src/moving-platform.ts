import { Component, moveSolid, registerPlatformMotion, SIMULATION_TIME_EPSILON, Solid, type PlatformStep, type PlatformPosition } from '@waica/engine'
import { Health } from './health.js'

/** A point of a 2D platform's path, relative to where it starts. */
export type PathPoint = [number, number]

type Offset = { x: number; y: number; z?: number }
interface Cursor {
  offset: Offset
  target: number
  forward: boolean
  waiting: number
}

const finiteOr0 = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const newCursor = (): Cursor => ({ offset: { x: 0, y: 0 }, target: 1, forward: true, waiting: 0 })

/** The points of a 2D path, starting point first, with missing or non-numeric coordinates read as 0. */
export function pathPoints(value: unknown): Offset[] {
  const points: Offset[] = [{ x: 0, y: 0 }]
  if (!Array.isArray(value)) return points
  for (const point of value) {
    const pair: unknown[] = Array.isArray(point) ? point : []
    points.push({ x: finiteOr0(pair[0]), y: finiteOr0(pair[1]) })
  }
  return points
}

function points3d(value: unknown): PlatformPosition[] {
  if (!Array.isArray(value) || value.length === 0) return []
  const points = [{ x: 0, y: 0, z: 0 }]
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 3) return []
    const coords: readonly unknown[] = point
    const [x, y, z] = coords
    if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number' || ![x, y, z].every(Number.isFinite)) return []
    points.push({ x, y, z })
  }
  return points
}

/** Advances to the next leg (or the return leg) after reaching a point. */
function turn(cursor: Cursor, count: number, loop: boolean): void {
  if (cursor.target >= count) cursor.target = 1
  else if (loop) cursor.target = (cursor.target + 1) % count
  else {
    if (cursor.forward && cursor.target === count - 1) cursor.forward = false
    else if (!cursor.forward && cursor.target === 0) cursor.forward = true
    cursor.target += cursor.forward ? 1 : -1
  }
}

function distance(from: Offset, to: Offset): number | null {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (to.z === undefined) return Math.hypot(dx, dy)
  const gap = Math.hypot(dx, dy, to.z - (from.z ?? 0))
  return Number.isFinite(gap) ? gap : null
}

function partway({ from, to }: { from: Offset; to: Offset }, budget: number, gap: number): Offset {
  const xy = { x: from.x + ((to.x - from.x) * budget) / gap, y: from.y + ((to.y - from.y) * budget) / gap }
  return to.z === undefined ? xy : { ...xy, z: (from.z ?? 0) + ((to.z - (from.z ?? 0)) * budget) / gap }
}

interface Pace {
  speed: number
  pause: number
  loop: boolean
  dt: number
}

/** Every leg visited this step, including intermediate vertices. Only the given cursor is changed. */
function advance(cursor: Cursor, points: readonly Offset[], { speed, pause, loop, dt }: Pace): Offset[] {
  if (cursor.waiting > SIMULATION_TIME_EPSILON) {
    cursor.waiting -= dt
    return []
  }
  const visited: Offset[] = []
  let budget = speed > 0 ? speed * dt : 0
  // The cap also ends a step on a path whose points all coincide.
  for (let hop = 0; hop <= points.length * 2; hop++) {
    if (!(budget > 0)) break
    const point = points[cursor.target] ?? points[0]
    if (!point) break
    const gap = distance(cursor.offset, point)
    if (gap === null) return []
    if (gap > budget) {
      cursor.offset = partway({ from: cursor.offset, to: point }, budget, gap)
      visited.push(cursor.offset)
      break
    }
    cursor.offset = { ...point }
    visited.push(cursor.offset)
    budget -= gap
    turn(cursor, points.length, loop)
    if (!(pause > 0)) continue
    cursor.waiting = pause
    break
  }
  return visited
}

function inRange(value: number, { min, max }: { min: number; max: number }): boolean {
  return Number.isFinite(value) && value >= min && value <= max
}

/** Travels from its start through XY (2D) or XYZ (3D) offsets in world axes. */
export class MovingPlatform extends Component {
  static override componentName = 'MovingPlatform'
  static override params = {
    path: { label: 'Path', kind: 'vector2-list' as const },
    speed: { label: 'Speed', min: 0.25, max: 20, step: 0.25 },
    pause: { label: 'Pause (s)', min: 0, max: 10, step: 0.1 },
    loop: { label: 'Loop' },
  }

  readonly #defaultPath: PathPoint[] = [[4, 0]]
  /** Points after the start, as world-axis offsets. */
  path: (PathPoint | [number, number, number])[] = this.#defaultPath
  /** Units per second along the path. */
  speed = 2
  /** Seconds it stands at each point it reaches. */
  pause = 0
  /** From the last point straight back to the start, instead of back the way it came. */
  loop = false

  #origin: PlatformPosition | null = null
  #cursor = newCursor()

  override onReady(): void {
    const { x, y, z } = this.entity.position
    if (this.game.space !== '3d') {
      this.#origin = { x, y, z }
      return
    }
    if (this.path === this.#defaultPath) this.path = [[4, 0, 0]]
    this.#cursor.offset = { x: 0, y: 0, z: 0 }
    registerPlatformMotion(this, {
      prepare: (at, dt) => this.#prepare(at, dt),
      inspect: () => this.#inspection(),
    })
  }

  override onUpdate(dt: number): void {
    if (this.game.space === '3d' || !this.#origin) return
    const points = pathPoints(this.path)
    if (points.length < 2 || advance(this.#cursor, points, { ...this.#pace(), dt }).length === 0) return
    const position = this.entity.position
    const dx = this.#origin.x + this.#cursor.offset.x - position.x
    const dy = this.#origin.y + this.#cursor.offset.y - position.y
    const solid = this.entity.get(Solid)
    if (!solid) {
      position.x += dx
      position.y += dy
      return
    }
    for (const squashed of moveSolid(solid, dx, dy)) squashed.get(Health)?.damage(Infinity, this.entity)
  }

  override inspectState(): unknown {
    return this.#inspection()
  }

  #inspection(): unknown {
    const { x: originX, y: originY, z: originZ } = this.#origin ?? { x: 0, y: 0, z: 0 }
    return {
      path: this.path, speed: this.speed, pause: this.pause, loop: this.loop,
      originX, originY, ...(this.game.space === '3d' ? { originZ } : {}), ...this.#cursor, offset: { ...this.#cursor.offset },
    }
  }

  #pace(): Omit<Pace, 'dt'> {
    return { speed: this.speed, pause: this.pause, loop: this.loop }
  }

  #prepare(at: PlatformPosition, dt: number): PlatformStep | null {
    const params = MovingPlatform.params
    if (!inRange(this.speed, params.speed) || !inRange(this.pause, params.pause) || typeof this.loop !== 'boolean') return null
    const points = points3d(this.path)
    if (points.length < 2) return null
    const origin = this.#origin ?? at
    const cursor = { ...this.#cursor }
    const visited = advance(cursor, points, { ...this.#pace(), dt })
    if (visited.length === 0 && cursor.waiting === this.#cursor.waiting) return null
    return {
      destinations: visited.map(({ x, y, z }) => ({ x: origin.x + x, y: origin.y + y, z: origin.z + (z ?? 0) })),
      commit: () => {
        this.#origin = origin
        this.#cursor = cursor
      },
    }
  }
}
