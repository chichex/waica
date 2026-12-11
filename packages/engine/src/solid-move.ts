import { collisionBody } from './collision-body.js'
import { collisionOverlap } from './collision-shape.js'
import type { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import { resolveSolidAxis, type CollisionAxis } from './solid-axis.js'
import { UNDERFOOT, type SolidBodyOptions } from './solid-slope.js'

/** Halvings that find how far a push must move a body to clear the Solid: a 0.05 move to within 5e-8. */
const PUSH_ITERATIONS = 20

/**
 * Component seam for a body that moving Solids carry and push (ADR 0042),
 * such as a character motor's hitbox. `getSolidRider()` returns its body and
 * the Solids it passes through, or null while it takes no part.
 */
export interface SolidRiderProvider {
  getSolidRider(): SolidBodyOptions | null
}

export function isSolidRiderProvider(value: unknown): value is SolidRiderProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as SolidRiderProvider).getSolidRider === 'function'
  )
}

/** One axis move of a Solid: along `axis` by `delta`. */
interface AxisMove {
  solid: Solid
  axis: CollisionAxis
  delta: number
}

/** One moveSolid call: the moving Solid, the bodies it can move and what it did to them. */
interface SolidMove {
  solid: Solid
  /** Every body that takes part, but those passing through the Solid, in entity order. */
  riders: readonly SolidBodyOptions[]
  /** The ones standing on it before it moved. */
  riding: ReadonlySet<SolidBodyOptions>
  squashed: Set<Entity>
}

/**
 * Moves a Solid's entity by `dx`, then by `dy`, carrying the bodies that stand
 * on it and pushing out of its way the ones it runs into (ADR 0042). A body
 * it pushes against another Solid with no room left stays where that Solid
 * stops it, inside the moved one: squashed. A one-way Solid carries what
 * stands on it and lifts what it rises into from above, but pushes nothing
 * sideways or down and squashes nothing: a body it overlaps passes through
 * it. A body already inside the Solid is left alone, like a move that starts
 * inside a Solid. The bodies are the components that opt in through
 * `getSolidRider()`. Returns the squashed entities, each once, in entity order.
 * A call that moves it nowhere asks no body anything.
 */
export function moveSolid(solid: Solid, dx: number, dy: number): Entity[] {
  const movesX = Number.isFinite(dx) && dx !== 0
  const movesY = Number.isFinite(dy) && dy !== 0
  if (!movesX && !movesY) return []
  const riders = ridersOf(solid)
  const move: SolidMove = {
    solid,
    riders,
    riding: new Set(riders.filter((rider) => standsOn(rider, solid))),
    squashed: new Set(),
  }
  if (movesX) moveAxis(move, { solid, axis: 'x', delta: dx })
  if (movesY) moveAxis(move, { solid, axis: 'y', delta: dy })
  return [...new Set(riders.map((rider) => rider.entity))].filter((entity) => move.squashed.has(entity))
}

/** The bodies of the Solid's scene that take part, but its own entity's and those passing through it. */
function ridersOf(solid: Solid): SolidBodyOptions[] {
  const riders: SolidBodyOptions[] = []
  for (const entity of solid.entity.game.entities) {
    if (entity === solid.entity) continue
    for (const component of entity.components) {
      if (!isSolidRiderProvider(component)) continue
      const rider = component.getSolidRider()
      if (rider && !rider.passThrough?.has(solid)) riders.push(rider)
    }
  }
  return riders
}

const overlaps = (rider: SolidBodyOptions, solid: Solid): boolean =>
  collisionOverlap(rider.body(), collisionBody(solid))

/** Whether the body stands on the Solid: clear of it, and on it once lowered by the underfoot margin. */
function standsOn(rider: SolidBodyOptions, solid: Solid): boolean {
  if (overlaps(rider, solid)) return false
  const position = rider.entity.position
  const y = position.y
  position.y = y - UNDERFOOT
  const on = overlaps(rider, solid)
  position.y = y
  return on
}

/**
 * Moves the Solid along one axis, then each body: one it entered is pushed
 * (when the Solid pushes that way) and squashed if it cannot get clear; one
 * that stood on it is carried.
 */
function moveAxis(move: SolidMove, axisMove: AxisMove): void {
  const { solid, riders, riding, squashed } = move
  const { axis, delta } = axisMove
  const inside = new Set(riders.filter((rider) => overlaps(rider, solid)))
  solid.entity.position[axis] += delta
  // A one-way Solid stops only what comes down onto it: it pushes only up.
  const pushes = !solid.oneWay || (axis === 'y' && delta > 0)
  for (const rider of riders) {
    if (inside.has(rider)) continue
    if (overlaps(rider, solid)) {
      if (pushes && !pushClear(rider, axisMove) && !solid.oneWay) squashed.add(rider.entity)
    } else if (riding.has(rider)) {
      shift(rider, axisMove)
    }
  }
}

/** Moves the body along the axis by `delta` (its target), stopped by every Solid but the moving one and those it passes through. */
function shift(rider: SolidBodyOptions, { solid, axis, delta }: AxisMove): void {
  const { entity, body } = rider
  const previous = entity.position[axis]
  entity.position[axis] = previous + delta
  resolveSolidAxis({ entity, axis, previous, body, passThrough: new Set([...(rider.passThrough ?? []), solid]) })
}

/**
 * Pushes a body the Solid moved into along the move, by the least part of
 * `delta` that clears it (all of it puts the two back as they were), stopped
 * by the other Solids. Returns whether it got clear.
 */
function pushClear(rider: SolidBodyOptions, { solid, axis, delta }: AxisMove): boolean {
  const position = rider.entity.position
  const start = position[axis]
  const sign = Math.sign(delta)
  let low = 0
  let high = Math.abs(delta)
  for (let iteration = 0; iteration < PUSH_ITERATIONS; iteration++) {
    const middle = (low + high) / 2
    position[axis] = start + sign * middle
    if (overlaps(rider, solid)) low = middle
    else high = middle
  }
  position[axis] = start
  shift(rider, { solid, axis, delta: sign * high })
  return !overlaps(rider, solid)
}
