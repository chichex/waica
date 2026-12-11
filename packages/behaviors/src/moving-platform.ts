import { Component, moveSolid, SIMULATION_TIME_EPSILON, Solid, type ComponentSpace } from '@waica/engine'
import { Health } from './health.js'

/** A point of a platform's path, relative to where it starts. */
export type PathPoint = [number, number]

interface Offset {
  x: number
  y: number
}

const finiteOr0 = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/**
 * The points a path visits, starting point first, from authored data: one
 * point per entry, a missing or non-numeric coordinate read as 0, the way the
 * inspector shows it (`validate_project` reports such a path).
 */
export function pathPoints(value: unknown): Offset[] {
  const points: Offset[] = [{ x: 0, y: 0 }]
  if (!Array.isArray(value)) return points
  for (const point of value) {
    const pair: unknown[] = Array.isArray(point) ? point : []
    points.push({ x: finiteOr0(pair[0]), y: finiteOr0(pair[1]) })
  }
  return points
}

/**
 * Moves its entity along a path (issue #315, ADR 0042): from where it starts
 * through each point of `path`, `[x, y]` offsets from that start, at `speed`
 * units per second, stopping `pause` seconds at every point it reaches. It
 * goes back the same way (`loop` false) or from the last point straight back
 * to the start (`loop` true), and round again, forever.
 *
 * With a `Solid` beside it, it is a moving platform: it moves through
 * `moveSolid`, so it carries what stands on it and pushes away what it runs
 * into, and a body it squashes against another Solid takes lethal damage to
 * its `Health`. A one-way Solid moves too: it carries its riders, lifts what
 * it rises into from above, and lets everything else through.
 *
 * Every Simulation Step moves it the same distance, its position always on
 * its path, so it travels the same way on every run.
 */
export class MovingPlatform extends Component {
  static override componentName = 'MovingPlatform'
  static override space: ComponentSpace = '2d'
  static override params = {
    path: { label: 'Path', kind: 'vector2-list' as const },
    speed: { label: 'Speed', min: 0.25, max: 20, step: 0.25 },
    pause: { label: 'Pause (s)', min: 0, max: 10, step: 0.1 },
    loop: { label: 'Loop' },
  }
  static override transient = ['originX', 'originY', 'offset', 'target', 'forward', 'waiting']

  /** The points it travels through after its start, as `[x, y]` offsets from where it starts. */
  path: PathPoint[] = [[4, 0]]
  /** Units per second along the path. */
  speed = 2
  /** Seconds it stands at each point it reaches. */
  pause = 0
  /** From the last point straight back to the start, instead of back the way it came. */
  loop = false

  private originX = 0
  private originY = 0
  /** Where it is on its path, relative to its start. */
  private offset: Offset = { x: 0, y: 0 }
  /** The index of the point it heads for, in pathPoints order. */
  private target = 1
  /** Whether it walks the path forward; back the way it came goes backward. */
  private forward = true
  /** Seconds left to stand at the point it reached. */
  private waiting = 0

  override onReady(): void {
    this.originX = this.entity.position.x
    this.originY = this.entity.position.y
  }

  override onUpdate(dt: number): void {
    const points = pathPoints(this.path)
    // Standing (pausing, or with no speed), it leaves the scene alone.
    if (points.length < 2 || !this.advance(points, dt)) return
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

  /** Moves the offset `speed * dt` along the path, or stands while it pauses at a point; false when it stands. */
  private advance(points: readonly Offset[], dt: number): boolean {
    if (this.waiting > SIMULATION_TIME_EPSILON) {
      this.waiting -= dt
      return false
    }
    if (!(this.speed > 0)) return false
    let budget = this.speed * dt
    // Points closer together than one step's run are passed in the same step;
    // the cap ends a step on a path whose points all coincide.
    for (let hop = 0; hop <= points.length * 2 && budget > 0; hop++) {
      const point = points[this.target] ?? points[0]
      if (!point) return true
      const gap = Math.hypot(point.x - this.offset.x, point.y - this.offset.y)
      if (gap > budget) {
        this.offset = {
          x: this.offset.x + ((point.x - this.offset.x) * budget) / gap,
          y: this.offset.y + ((point.y - this.offset.y) * budget) / gap,
        }
        return true
      }
      this.offset = { x: point.x, y: point.y }
      budget -= gap
      this.target = this.nextTarget(points.length)
      if (this.pause > 0) {
        this.waiting = this.pause
        return true
      }
    }
    return true
  }

  /** The point after the current target: round the loop, or turning back at either end. */
  private nextTarget(count: number): number {
    if (this.target >= count) return 1
    if (this.loop) return (this.target + 1) % count
    if (this.forward && this.target === count - 1) this.forward = false
    else if (!this.forward && this.target === 0) this.forward = true
    return this.target + (this.forward ? 1 : -1)
  }
}
