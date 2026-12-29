import { collisionBody } from './collision-body.js'
import { collisionBounds, collisionOverlap, unionBounds, type CollisionBody } from './collision-shape.js'
import type { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import { nearSolids } from './scene-solids.js'

export type CollisionAxis = 'x' | 'y'

export interface SolidAxisOptions {
  /** Dynamic entity whose axis position has already been moved to its target. */
  entity: Entity
  axis: CollisionAxis
  /** Known pre-move position on this axis. */
  previous: number
  /**
   * Current world-space collision body; read again as the axis position
   * changes. Without `solids` it must only move along with the entity: the
   * Solids are read around where it stands at `previous` and at the target,
   * so one that grows or shifts in between can pass through a Solid. A body
   * like that passes `solids`.
   */
  body(): CollisionBody
  /** Receives each nearest Solid that blocks this axis move. */
  onContact?(solid: Solid): void
  /** Solids this move ignores entirely: the one-way platforms a body is dropping through. */
  passThrough?: ReadonlySet<Solid>
  /**
   * The Solids it moves among, for a caller that makes several moves in one
   * Simulation Step and reads them once: `nearSolids` around all of them.
   * When absent, the ones near this move are read.
   */
  solids?: readonly Solid[]
}

const CONTACT_TOLERANCE = 1e-7
/** How much wider than the move its Solids are read: its last sample may round a hair past the target. */
const READ_MARGIN = 1e-6
/** How many times a contact is resolved again against the Solids a body passed on its way to it. */
const PASSED_LIMIT = 4

/** The scene's Solids near the whole move: the body slides in a straight line between its two ends. Leaves the axis at its target. */
function solidsAlong(options: SolidAxisOptions): Solid[] {
  const { entity, axis, previous } = options
  const position = entity.position
  const target = position[axis]
  const end = collisionBounds(options.body())
  position[axis] = previous
  const start = collisionBounds(options.body())
  position[axis] = target
  const { left, right, top, bottom } = unionBounds(start, end)
  return nearSolids(entity, {
    left: left - READ_MARGIN,
    right: right + READ_MARGIN,
    top: top + READ_MARGIN,
    bottom: bottom - READ_MARGIN,
  })
}

/**
 * The Solids that can block a move along `axis` toward `target`: every Solid
 * but the passed-through ones, and a one-way Solid only for a downward move
 * (whether the body starts outside it is the caller's pre-overlap rule).
 */
function blockingSolids(options: SolidAxisOptions, target: number): Solid[] {
  const { axis, previous, passThrough } = options
  const downward = axis === 'y' && target < previous
  return (options.solids ?? solidsAlong(options)).filter(
    (solid) => !passThrough?.has(solid) && (!solid.oneWay || downward),
  )
}

/** Where a blocked move stops along its axis, and the Solids it touches there. */
interface Contact {
  at: number
  solids: Solid[]
}

/**
 * The nearest point of the move along `[free, blocked]`, from where the body
 * overlaps none of `blockers` toward where it overlaps each, at which it
 * touches one of them, and every one it touches there. More than one Solid
 * can occupy a sample: each is resolved from the same known-free point.
 */
function nearestContact(options: SolidAxisOptions, [free, blocked]: [number, number], blockers: readonly Solid[]): Contact {
  const { entity, axis } = options
  const position = entity.position
  let contact: Contact = { at: blocked, solids: [] }
  let contactDistance = Infinity
  for (const solid of blockers) {
    let open = free
    let closed = blocked
    for (let iteration = 0; iteration < 14; iteration++) {
      const middle = (open + closed) / 2
      position[axis] = middle
      if (collisionOverlap(options.body(), collisionBody(solid))) closed = middle
      else open = middle
    }
    const distance = Math.abs(open - free)
    if (distance < contactDistance - CONTACT_TOLERANCE) {
      contact = { at: open, solids: [solid] }
      contactDistance = distance
    } else if (Math.abs(distance - contactDistance) <= CONTACT_TOLERANCE) {
      contact.solids.push(solid)
    }
  }
  return contact
}

/**
 * Moves a contact found from `free` back from the Solids among `candidates`
 * the body is inside of there, which it passed between two samples, as
 * often as PASSED_LIMIT.
 */
function backFromPassed(options: SolidAxisOptions, [free, first]: [number, Contact], candidates: readonly Solid[]): Contact {
  const { entity, axis } = options
  let contact = first
  for (let pass = 0; pass < PASSED_LIMIT; pass++) {
    entity.position[axis] = contact.at
    const there = options.body()
    const passed = candidates.filter((solid) => collisionOverlap(there, collisionBody(solid)))
    if (passed.length === 0) break
    contact = nearestContact(options, [free, contact.at], passed)
  }
  return contact
}

/** A rectangle; a body with no shape is one. */
const isBox = (body: CollisionBody): boolean => body.shape !== 'circle' && body.shape !== 'polygon'

/**
 * Resolves one axis against scene Solids. Large displacements are split into
 * body-sized steps so a thin wall cannot sit entirely between two samples.
 * A thin part of a body, such as a pointed underside, can still pass a thin
 * corner between two samples and be stopped by another Solid while inside
 * it; the contact is then resolved against the corner it passed, so a move
 * never ends inside a Solid it started outside of. A box longer than a
 * sample cannot pass one: each point of a Solid is inside it over a run of
 * positions as long as the box, so some sample lands in every such run. A
 * one-way Solid blocks only a downward move that starts outside it.
 * Returns whether a new contact blocked the move.
 */
export function resolveSolidAxis(options: SolidAxisOptions): boolean {
  const { entity, axis, previous, body, onContact } = options
  const position = entity.position
  const target = position[axis]
  const solids = blockingSolids(options, target)

  position[axis] = previous
  // Preserve the established spawn-inside-wall bail: pre-existing overlaps
  // are ignored for this move rather than becoming arbitrary push-out rules.
  // The body is read once per sample, not once per Solid: it stands still while they are tested.
  const start = body()
  const ignored = new Set(
    solids.filter((solid) => collisionOverlap(start, collisionBody(solid))),
  )

  const bounds = collisionBounds(body())
  const extent = axis === 'x' ? bounds.right - bounds.left : bounds.top - bounds.bottom
  const maxStep = Math.max(extent / 2, 0.05)
  const displacement = target - previous
  const steps = Math.max(1, Math.ceil(Math.abs(displacement) / maxStep))
  const passable = !isBox(body()) || extent <= maxStep
  let free = previous

  for (let step = 1; step <= steps; step++) {
    const candidate = previous + displacement * (step / steps)
    position[axis] = candidate
    const sample = body()
    const blockers = solids.filter(
      (solid) => !ignored.has(solid) && collisionOverlap(sample, collisionBody(solid)),
    )
    if (blockers.length === 0) {
      free = candidate
      continue
    }

    const first = nearestContact(options, [free, candidate], blockers)
    const contact = passable ? backFromPassed(options, [free, first], solids.filter((solid) => !ignored.has(solid))) : first
    position[axis] = contact.at
    for (const solid of contact.solids) onContact?.(solid)
    return true
  }

  position[axis] = target
  return false
}
