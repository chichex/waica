import { RigidBody } from '../components/rigid-body.js'
import { parentOf } from '../entity-hierarchy.js'
import type { BodyRecord } from './body-sync.js'
import type { PassingBodies } from './passes-through.js'
import type { RapierCollider, RapierModule, RapierWorld } from './rapier-module.js'

interface Point {
  x: number
  y: number
  z: number
}

/** A move on the ground plane: a way out of a wall never rises or sinks. */
interface LevelMove {
  x: number
  z: number
}

/** A record the character controller moves: a kinematic body with its own RigidBody. */
export interface Character extends BodyRecord {
  readonly rigid: RigidBody
}

/** A solid a body is inside of and gets out of sideways. */
interface Wall {
  readonly solid: RapierCollider
  readonly depth: number
  /** The unit direction of the nearest way out, on the ground plane; null when the body is buried in the solid. */
  readonly way: LevelMove | null
}

/** A body's collider read at a point, which may not be where it is. */
interface Posed {
  readonly shape: RapierCollider
  readonly at: Point
}

/** The walls a body is inside of at a point. */
export interface Overlap extends Posed {
  readonly walls: readonly Wall[]
}

/** How deep in a solid a body starts to overlap it: a tenth of the gap the controller keeps, so touching is not overlapping. */
const TOUCH = 1e-3
/** The least a surface's normal leans from the vertical for it to have a side to get out by. */
const LEAST_LEAN = 1e-3
/** Farther than any collider reaches from its centre: how far a ray from inside one may go to leave it. */
const FAR = 1e4
const STILL: Readonly<Point> = { x: 0, y: 0, z: 0 }

/** How far a collider reaches from its centre along `direction`, a unit vector: where a ray from its centre leaves it. */
export function reachAlong(R: RapierModule, shape: RapierCollider, direction: Point): number {
  return shape.castRay(new R.Ray(shape.translation(), direction), FAR, false)
}

/** Whether a solid is a Model's triangles, a surface with no inside, which may have both walls and floors. */
export function isMesh(R: RapierModule, solid: RapierCollider): boolean {
  return solid.shapeType() === R.ShapeType.TriMesh
}

/**
 * Reads the walls a kinematic body is inside of and the ways out of them (ADR
 * 0069). A wall is what stops a walk and stays put: a solid collider of any
 * layer whose nearest side is steeper than the body's `maxSlope`. Rapier's
 * contact query says which side that is; how far it is comes from casting the
 * body back onto the solid from outside, since the query now and then
 * misreads a large box (ADR 0057).
 */
export class CharacterOverlap {
  constructor(
    private readonly R: RapierModule,
    private readonly world: RapierWorld,
    private readonly bodies: PassingBodies,
  ) {}

  /** The walls the body is inside of, or the solids it is buried in, where `moved` leaves it. */
  read(record: Character, moved: Readonly<Point>): Overlap {
    const { shape } = record
    const { x, y, z } = shape.translation()
    const at = { x: x + moved.x, y: y + moved.y, z: z + moved.z }
    const { EXCLUDE_SENSORS, ONLY_FIXED } = this.R.QueryFilterFlags
    const solids: RapierCollider[] = []
    // Read after the query: Rapier's world is borrowed while it runs.
    const collect = (solid: RapierCollider): boolean => solids.push(solid) > 0
    const flags = EXCLUDE_SENSORS | ONLY_FIXED
    this.world.intersectionsWithShape(at, shape.rotation(), shape.shape, collect, flags, undefined, shape, undefined, this.bodies.stops(shape))
    const walls = solids.flatMap((solid) => {
      const wall = this.isCarried(solid) ? null : this.wallOf(record, solid, at)
      return wall ? [wall] : []
    })
    return { shape, at, walls }
  }

  /** Whether `solid` is a wall that the body, where it is now, gets out of sideways. */
  isWall(record: Character, solid: RapierCollider): boolean {
    const overlap = this.read(record, STILL)
    const way = overlap.walls.find((wall) => wall.solid.handle === solid.handle)?.way
    return way ? Number.isFinite(this.leaving(overlap, solid, way)) : false
  }

  /**
   * The moves that may take the body out of every wall with `gap` to spare, in
   * the order to try them: out by the nearest side of each wall, then along
   * the deepest one, which is how it leaves two walls in a row whose nearest
   * sides face each other. None when it is buried. None crosses a wall the
   * body is in; the caller checks the rest of the way.
   */
  waysOut(overlap: Overlap, gap: number): LevelMove[] {
    if (overlap.walls.some(({ way }) => way === null)) return []
    const walls = [...overlap.walls].sort((a, b) => b.depth - a.depth)
    const { x, z } = walls[0]?.way ?? { x: 0, z: 0 }
    const sides = [{ x: -z, z: x }, { x: z, z: -x }].map((side) => this.outAlong(overlap, side, gap))
    return [this.outOfEach({ ...overlap, walls }, gap), ...sides].filter((way) => way !== null)
  }

  /**
   * Out of every wall straight along `side`, or null when that is not how it
   * gets out of each: a wall it leaves sooner the other way is one it would
   * cross.
   */
  private outAlong(overlap: Overlap, side: LevelMove, gap: number): LevelMove | null {
    let far = 0
    for (const { solid } of overlap.walls) {
      const left = this.leaving(overlap, solid, side)
      if (left === Infinity || left > this.leaving(overlap, solid, { x: -side.x, z: -side.z })) return null
      far = Math.max(far, left)
    }
    return { x: side.x * (far + gap), z: side.z * (far + gap) }
  }

  /** Out by the nearest side of each wall, one after another: each adds only what the ones before it left to go. Null when one has no way out. */
  private outOfEach({ shape, at, walls }: Overlap, gap: number): LevelMove | null {
    const out = { x: 0, z: 0 }
    for (const { solid, way } of walls) {
      if (way === null) continue
      const left = this.leaving({ shape, at: { x: at.x + out.x, y: at.y, z: at.z + out.z } }, solid, way)
      if (left === Infinity) return null
      if (left === 0) continue
      out.x += way.x * (left + gap)
      out.z += way.z * (left + gap)
    }
    return out
  }

  /**
   * How far along `way` the body goes to be out of `solid`: 0 when it is out
   * already, and Infinity when its own width does not take it out. The way out
   * of a mesh may lie over a floor of the same mesh that is not level, which
   * the cast meets before the wall, so the nearer of two readings counts: the
   * cast's, and that of the face the body is in.
   */
  private leaving(posed: Posed, solid: RapierCollider, way: LevelMove): number {
    const cast = this.castOut(posed, solid, way)
    return isMesh(this.R, solid) ? Math.min(cast, this.faceOut(posed, solid, way)) : cast
  }

  /** How far along `way` the face that the body is deepest in stops holding it: 0 when it is in none, and Infinity when `way` does not lead out of that face. */
  private faceOut({ shape, at }: Posed, solid: RapierCollider, way: LevelMove): number {
    const contact = solid.contactShape(shape.shape, at, shape.rotation(), 0)
    if (contact === null || contact.distance >= -TOUCH) return 0
    const toward = contact.normal1.x * way.x + contact.normal1.z * way.z
    return toward > LEAST_LEAN ? -contact.distance / toward : Infinity
  }

  /** `leaving` as a cast reads it: the body goes back onto the solid from its own width away. */
  private castOut({ shape, at }: Posed, solid: RapierCollider, way: LevelMove): number {
    const width = 2 * reachAlong(this.R, shape, { x: way.x, y: 0, z: way.z })
    const outside = { x: at.x + way.x * width, y: at.y, z: at.z + way.z * width }
    const back = { x: -way.x, y: 0, z: -way.z }
    const hit = solid.castShape(STILL, shape.shape, outside, shape.rotation(), back, 0, width, true)
    if (hit === null) return 0
    return hit.time_of_impact > 0 ? width - hit.time_of_impact : Infinity
  }

  /** `solid` as a wall to the body at `at`, or null when the body only touches it, or is in it by its top or its underside. */
  private wallOf({ shape, rigid }: Character, solid: RapierCollider, at: Point): Wall | null {
    const contact = solid.contactShape(shape.shape, at, shape.rotation(), 0)
    if (contact === null || contact.distance >= -TOUCH) return null
    const { distance, normal1: out } = contact
    const depth = -distance
    if (depth >= 2 * reachAlong(this.R, shape, out)) return { solid, depth, way: null }
    const lean = Math.hypot(out.x, out.z)
    if (lean <= Math.max(LEAST_LEAN, Math.sin((rigid.maxSlope * Math.PI) / 180))) return null
    return { solid, depth, way: { x: out.x / lean, z: out.z / lean } }
  }

  /** Whether a fixed solid hangs from a body, which carries it: like the body itself, it pushes nothing out (ADR 0050). */
  private isCarried(solid: RapierCollider): boolean {
    for (let at = this.bodies.recordOf(solid.handle)?.entity ?? null; at; at = parentOf(at)) if (at.has(RigidBody)) return true
    return false
  }
}
