import {
  slopeRise,
  snapToSolidGround,
  solidFooting,
  solidsOverlapping,
  type CollisionBody,
  type CollisionPoint,
  type Entity,
  type Solid,
  type SolidFooting,
} from '@waica/engine'

/** How much steeper than `maxSlope` the sides of the pointed underside are, so a step's edge against one is never walkable. */
const POINT_MARGIN_DEGREES = 5
/** The pointed underside never takes more than this share of the hitbox's height. */
const POINT_HEIGHT_CAP = 0.75
/** A surface flatter than this rise over run is level ground. */
const LEVEL = 1e-9

/** One motor step's view of its body and the scene's Solids, as `settleFooting` reads them. */
export interface FootingMove {
  entity: Entity
  /** The scene's Solids but the motor's own, read once this step. */
  solids: readonly Solid[]
  /** The one-way Solids it is dropping through. */
  passThrough: ReadonlySet<Solid>
  maxSlope: number
  /** The hitbox's width. */
  width: number
  /** The hitbox as a box, and with its pointed underside, at the motor's position. */
  box(): CollisionBody
  pointed(): CollisionBody
}

/** What the motor's feet are after a step: pointed or not, and the steep surface it slides down, if any. */
export interface Footing {
  pointed: boolean
  /** The rise over run of a surface steeper than `maxSlope` that is all that holds it: it slides down it. */
  slide: number | null
}

/**
 * The hitbox's pointed underside, in normalized polygon points: a box whose
 * bottom corners are cut away up to a point under its center, the sides a
 * little steeper than `maxSlope` and no taller than three quarters of the
 * box. Standing on a Walkable Slope, only the point touches it, so the
 * center sits on the surface; a step's edge against a side is too steep to
 * walk up (ADR 0059).
 */
export function pointedUnderside(width: number, height: number, maxSlope: number): CollisionPoint[] {
  const degrees = Math.min(Math.max(maxSlope, 0) + POINT_MARGIN_DEGREES, 89)
  const rise = Math.min((Math.abs(width) / 2) * Math.tan((degrees * Math.PI) / 180), Math.abs(height) * POINT_HEIGHT_CAP)
  const side = -0.5 + (height === 0 ? 0 : rise / Math.abs(height))
  return [[-0.5, 0.5], [-0.5, side], [0, -0.5], [0.5, side], [0.5, 0.5]]
}

const tilted = (slope: number): boolean => Math.abs(slope) > LEVEL

/** Whether a corner of the body rests on a Walkable Slope that is not level. */
function onWalkableTilt(footing: SolidFooting, maxSlope: number): boolean {
  const steepest = slopeRise(1, maxSlope)
  return footing.slopes.some((slope) => tilted(slope) && Math.abs(slope) <= steepest)
}

/**
 * The surface it slides down: every surface its corners rest on is steeper
 * than `maxSlope` and falls away the same way, and no Solid's corner holds it
 * up; the gentlest of them. Null when anything else holds it, or when it is
 * wedged between surfaces falling away both ways.
 */
function steepOnly(footing: SolidFooting, maxSlope: number): number | null {
  const { slopes } = footing
  const steepest = slopeRise(1, maxSlope)
  if (slopes.length === 0 || footing.onCorner || slopes.some((slope) => Math.abs(slope) <= steepest)) return null
  if (new Set(slopes.map(Math.sign)).size > 1) return null
  return slopes.reduce((gentlest, slope) => (Math.abs(slope) < Math.abs(gentlest) ? slope : gentlest))
}

/** Whether the box would be inside a Solid where the motor is: then the pointed underside has to stay. */
function boxBlocked(move: FootingMove): boolean {
  const solids = move.solids.filter((solid) => !move.passThrough.has(solid))
  return solidsOverlapping(move.box(), solids).length > 0
}

/**
 * Drops the pointed underside onto the ground at most as far below as a box
 * floats over a Walkable Slope, and returns what it rests on there: the
 * Solids, or null with the motor back where it was when nothing is that close.
 */
function dropPointed(move: FootingMove): Solid[] | null {
  const ground: Solid[] = []
  const found = snapToSolidGround({
    entity: move.entity,
    body: () => move.pointed(),
    passThrough: move.passThrough,
    solids: move.solids,
    distance: slopeRise(move.width / 2, move.maxSlope),
    onContact: (solid) => ground.push(solid),
  })
  return found ? ground : null
}

/**
 * Whether the pointed underside, dropped from a box held up by a corner,
 * comes to rest on a Walkable Slope: the box stands past the top of a slope
 * it is about to walk down. Elsewhere, as past a ledge's edge, the motor is
 * put back where it was.
 */
function slopeBelowCorner(move: FootingMove): boolean {
  const position = move.entity.position
  const y = position.y
  const ground = dropPointed(move)
  if (ground && onWalkableTilt(solidFooting(move.pointed(), ground), move.maxSlope)) return true
  position.y = y
  return false
}

/**
 * Settles the motor's feet once a step's moves are done (ADR 0059). In the
 * air the pointed underside turns back into the box as soon as the box fits.
 * On the ground, a motor that only a surface steeper than `maxSlope` holds up
 * slides; one whose box rests a corner on a Walkable Slope, or stands past
 * the top of one, takes the pointed underside and drops onto its point; and
 * one whose point rests on level ground goes back to the box where it fits.
 * Everywhere else, as on and off a ledge, the box stays a box. `ground` is
 * what the step's downward move came to rest on, null in the air.
 */
export function settleFooting(move: FootingMove, pointed: boolean, ground: readonly Solid[] | null): Footing {
  if (!ground) return { pointed: pointed && boxBlocked(move), slide: null }
  const footing = solidFooting(pointed ? move.pointed() : move.box(), ground)
  const slide = steepOnly(footing, move.maxSlope)
  if (slide !== null) return { pointed, slide }
  if (pointed) return { pointed: onWalkableTilt(footing, move.maxSlope) || boxBlocked(move), slide: null }
  return { pointed: boxTakesPoint(move, footing), slide: null }
}

/**
 * Whether a box standing on the ground takes the pointed underside: when it
 * rests a corner on a Walkable Slope, dropped onto its point, or when it
 * stands past the top of one, dropped onto it. Never with `maxSlope` 0.
 */
function boxTakesPoint(move: FootingMove, footing: SolidFooting): boolean {
  if (!(move.maxSlope > 0)) return false
  if (onWalkableTilt(footing, move.maxSlope)) {
    dropPointed(move)
    return true
  }
  return footing.onCorner && footing.overhangs && slopeBelowCorner(move)
}
