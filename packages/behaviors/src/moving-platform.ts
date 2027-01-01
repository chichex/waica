import { Component, moveSolid, registerPlatformMotion, SIMULATION_TIME_EPSILON, Solid, type PlatformStep, type PlatformPosition } from '@waica/engine'
import { Health } from './health.js'

/** A point of a 2D platform's path, relative to where it starts. */
export type PathPoint = [number, number]
/** A world-axis offset in a 3D platform's path. */
export type PathPoint3D = [number, number, number]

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

class MovingPlatform<Point extends PathPoint3D = never> extends Component {
  static override componentName = 'MovingPlatform'
  static override params = {
    path: { label: 'Path', kind: 'vector2-list' as const },
    speed: { label: 'Speed', min: 0.25, max: 20, step: 0.25 },
    pause: { label: 'Pause (s)', min: 0, max: 10, step: 0.1 },
    loop: { label: 'Loop' },
  }

  static override transient = ['originX', 'originY', 'offset', 'target', 'forward', 'waiting']

  readonly #defaultPath: PathPoint[] = [[4, 0]]
  /** Authored offsets after the start. The omitted path uses the scene's dimensional default. */
  path: (PathPoint | Point)[] = this.#defaultPath
  /** Units per second along the path. */
  speed = 2
  /** Seconds it stands at each point it reaches. */
  pause = 0
  /** From the last point straight back to the start, instead of back the way it came. */
  loop = false

  // Keep the 2D fields discoverable by ordinary runtime inspection, also on subclasses.
  private originX = 0
  private originY = 0
  private offset: Offset = { x: 0, y: 0 }
  private target = 1
  private forward = true
  private waiting = 0

  #origin: PlatformPosition | null = null
  #cursor: Cursor = { ...newCursor(), offset: { x: 0, y: 0, z: 0 } }
  #unregister?: () => void

  override onReady(): void {
    if (this.game.space !== '3d') {
      this.originX = this.entity.position.x
      this.originY = this.entity.position.y
      return
    }
    this.#unregister = registerPlatformMotion(this, {
      prepare: (at, dt) => this.#prepare(at, dt),
      inspect: () => this.#inspection(),
    })
  }

  override onDestroy(): void {
    this.#unregister?.()
  }

  override onUpdate(dt: number): void {
    if (this.game.space === '3d') return
    const points = pathPoints(this.path)
    if (points.length < 2) return
    const cursor = { offset: this.offset, target: this.target, forward: this.forward, waiting: this.waiting }
    const visited = advance(cursor, points, { ...this.#pace(), dt })
    Object.assign(this, cursor)
    if (visited.length === 0) return
    const position = this.entity.position
    const dx = this.originX + this.offset.x - position.x
    const dy = this.originY + this.offset.y - position.y
    const solid = this.entity.get(Solid)
    if (!solid) {
      position.x += dx
      position.y += dy
      return
    }
    for (const squashed of moveSolid(solid, dx, dy)) squashed.get(Health)?.damage(Infinity, this.entity)
  }

  /** The authored path or, if omitted, the XYZ path this platform uses in 3D. */
  pathIn3D(): readonly (PathPoint | PathPoint3D)[] {
    return this.#path3d()
  }

  #path3d(): readonly (PathPoint | PathPoint3D)[] {
    // A script may write its own points into the array the platform was created with.
    const [only] = this.path
    const untouched = this.path === this.#defaultPath && this.path.length === 1 && only?.length === 2 && only[0] === 4 && only[1] === 0
    return untouched ? [[4, 0, 0]] : this.path
  }

  #inspection(): unknown {
    const { x: originX, y: originY, z: originZ } = this.#origin ?? this.entity.position
    return {
      path: this.#path3d(), speed: this.speed, pause: this.pause, loop: this.loop,
      originX, originY, originZ, ...this.#cursor, offset: { ...this.#cursor.offset },
    }
  }

  #pace(): Omit<Pace, 'dt'> {
    return { speed: this.speed, pause: this.pause, loop: this.loop }
  }

  #prepare(at: PlatformPosition, dt: number): PlatformStep | null {
    // Capture the resolved starting pose even if the first move is blocked.
    const origin = this.#origin ??= at
    const params = MovingPlatform.params
    if (!inRange(this.speed, params.speed) || !inRange(this.pause, params.pause) || typeof this.loop !== 'boolean') return null
    const points = points3d(this.#path3d())
    if (points.length < 2) return null
    const cursor = { ...this.#cursor }
    const visited = advance(cursor, points, { ...this.#pace(), dt })
    if (cursor.waiting <= SIMULATION_TIME_EPSILON) cursor.waiting = 0
    if (visited.length === 0 && cursor.waiting === this.#cursor.waiting) return null
    return {
      destinations: visited.map(({ x, y, z }) => ({ x: origin.x + x, y: origin.y + y, z: origin.z + (z ?? 0) })),
      commit: () => { this.#cursor = cursor },
    }
  }
}

type MovingPlatformApi<Point extends PathPoint3D = never> = MovingPlatform<Point>
/** Travels through XY offsets by default; use `MovingPlatform<PathPoint3D>` to author XYZ offsets in TypeScript. */
// Keep the XY constructor last so Entity.add/get infer the legacy path type without a type argument.
const MovingPlatformApi: typeof MovingPlatform & { new(): MovingPlatform } = MovingPlatform
export { MovingPlatformApi as MovingPlatform }
