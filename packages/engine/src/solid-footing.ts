import { collisionBody } from './collision-body.js'
import {
  collisionBounds,
  collisionOverlap,
  collisionVertices,
  type CollisionBody,
  type CollisionPoint,
} from './collision-shape.js'
import type { Solid } from './components/solid.js'

/**
 * How close a point lies to a surface to rest on it: well past the precision
 * the solver settles a contact to, well short of any gap worth seeing.
 */
const TOUCH = 1 / 1024
/** An edge narrower than this along x is a side, never a surface to stand on. */
const SIDE = 1e-9

/** How a body that rests on Solids is held up (ADR 0059). */
export interface SolidFooting {
  /**
   * The rise over run (dy/dx) of each surface that looks up and that a corner
   * of the body rests on: 0 for level ground, positive rising to the right.
   * A corner on the joint of two surfaces reports both.
   */
  readonly slopes: readonly number[]
  /** Whether a corner of a Solid holds up an edge of the body's underside, as a ledge's edge holds up a box past it. */
  readonly onCorner: boolean
  /** Whether a lowest corner of the body rests on nothing, as one does past a ledge's edge or uphill of a slope's foot. */
  readonly overhangs: boolean
}

/** Twice the signed area of an outline: positive when it winds counterclockwise. */
function signedArea(outline: readonly CollisionPoint[]): number {
  let area = 0
  let previous = outline.at(-1)
  for (const point of outline) {
    if (previous) area += previous[0] * point[1] - point[0] * previous[1]
    previous = point
  }
  return area
}

/** Calls `visit` with each edge of a closed outline whose outward side looks up (`up`) or down. */
function forEachFacingEdge(
  outline: readonly CollisionPoint[],
  up: boolean,
  visit: (from: CollisionPoint, to: CollisionPoint) => void,
): void {
  const winding = Math.sign(signedArea(outline))
  let previous = outline.at(-1)
  for (const point of outline) {
    if (previous) {
      const dx = point[0] - previous[0]
      // Counterclockwise, the outward side of an edge running toward -x looks up.
      if (Math.abs(dx) > SIDE && (dx * winding < 0) === up) visit(previous, point)
    }
    previous = point
  }
}

/** The distance from a point to a segment. */
function distanceToSegment(point: CollisionPoint, from: CollisionPoint, to: CollisionPoint): number {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const along = ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / (dx * dx + dy * dy)
  const t = Math.min(Math.max(along, 0), 1)
  return Math.hypot(point[0] - (from[0] + t * dx), point[1] - (from[1] + t * dy))
}

/** The slope of each up-looking edge of an outline that a point rests on. */
function slopesUnder(outline: readonly CollisionPoint[], point: CollisionPoint): number[] {
  const slopes: number[] = []
  forEachFacingEdge(outline, true, (from, to) => {
    // + 0 turns a level edge's -0 into 0.
    if (distanceToSegment(point, from, to) <= TOUCH) slopes.push((to[1] - from[1]) / (to[0] - from[0]) + 0)
  })
  return slopes
}

/** Whether a Solid's vertex holds up the inside of a down-looking edge of the body, away from its corners. */
function holdsUnderside(body: readonly CollisionPoint[], vertex: CollisionPoint): boolean {
  let held = false
  forEachFacingEdge(body, false, (from, to) => {
    const inside = Math.min(from[0], to[0]) + TOUCH < vertex[0] && vertex[0] < Math.max(from[0], to[0]) - TOUCH
    if (inside && distanceToSegment(vertex, from, to) <= TOUCH) held = true
  })
  return held
}

/**
 * How `body` rests on `solids`, the ones it stands on (a downward move's
 * contacts): which surfaces its corners rest on and how steep they are,
 * whether a corner of a Solid holds up its underside instead, and whether a
 * lowest corner hangs over nothing. It reads the outlines of the Solids it is
 * given, of any shape, and moves nothing.
 */
export function solidFooting(body: CollisionBody, solids: readonly Solid[]): SolidFooting {
  const corners = collisionVertices(body)
  const bottom = collisionBounds(body).bottom
  const outlines = solids.map((solid) => collisionVertices(collisionBody(solid)))
  const slopes: number[] = []
  let overhangs = false
  for (const corner of corners) {
    const under = outlines.flatMap((outline) => slopesUnder(outline, corner))
    slopes.push(...under)
    if (under.length === 0 && corner[1] - bottom <= TOUCH) overhangs = true
  }
  const onCorner = outlines.some((outline) => outline.some((vertex) => holdsUnderside(corners, vertex)))
  return { slopes, onCorner, overhangs }
}

/** The Solids, of those given, whose shape overlaps `body`: what a body put there would be inside of. */
export function solidsOverlapping(body: CollisionBody, solids: readonly Solid[]): Solid[] {
  return solids.filter((solid) => collisionOverlap(body, collisionBody(solid)))
}
