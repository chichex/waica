import type { Collider } from './components/collider.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import type { BodyRecord } from './physics-3d/body-sync.js'
import type { PhysicsWorld } from './physics-3d/physics-world.js'
import {
  recordsAtPoint,
  recordsInVolume,
  worldRayHits,
  worldShapeCast,
  type CastVolume3d,
  type Point3d,
  type QueryVolume3d,
  type WorldRayHit,
} from './physics-3d/world-queries.js'
import type { ComponentClasses, NearestSpatialQueryFilter, SpatialQueryFilter } from './spatial-query.js'

export type { CastVolume3d, Point3d, QueryColliders3d, QueryVolume3d } from './physics-3d/world-queries.js'

/** The first solid collider a 3D ray or a swept volume reached, with its entity and the crossing (issue #159 CA-21, issue #208). */
export interface RayHit3d<T extends Entity = Entity> {
  readonly entity: T
  readonly collider: Collider
  readonly distance: number
  readonly point: Readonly<Point3d>
  readonly normal: Readonly<Point3d>
}

type Filter = SpatialQueryFilter<ComponentClasses> | undefined
type NearestFilter = NearestSpatialQueryFilter<ComponentClasses> | undefined

/** The structural part of the entity filter the 2D forms use (`with`, `without`, `exclude`), shared with the 3D ones (`spatial-query.ts` owns it). */
export interface EntityRules {
  matchesCommon(entity: Entity, filter: NearestFilter): boolean
}

const isPoint3d = (value: unknown): value is Point3d =>
  typeof value === 'object' && value !== null && ['x', 'y', 'z'].every((axis) => Number.isFinite(Reflect.get(value, axis)))

const isExtent = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** An absent or known collider domain, and an absent or finite box yaw: the optional parts of a volume. */
function hasValidOptions(value: object): boolean {
  const colliders: unknown = Reflect.get(value, 'colliders')
  const yaw: unknown = Reflect.get(value, 'yaw')
  const knownDomain = colliders === undefined || colliders === 'sensors' || colliders === 'all'
  return knownDomain && (yaw === undefined || (typeof yaw === 'number' && Number.isFinite(yaw)))
}

/** A finite box or sphere with a place: anything else is a volume Rapier cannot test. */
function isVolume3d(value: unknown): value is QueryVolume3d {
  if (typeof value !== 'object' || value === null || !isPoint3d(Reflect.get(value, 'center')) || !hasValidOptions(value)) return false
  const shape: unknown = Reflect.get(value, 'shape')
  if (shape === 'sphere') return isExtent(Reflect.get(value, 'radius'))
  const size: unknown = Reflect.get(value, 'size')
  return shape === 'box' && typeof size === 'object' && size !== null && ['x', 'y', 'z'].every((axis) => isExtent(Reflect.get(size, axis)))
}

/** A direction's unit vector, or null for one that is not a finite, non-zero `{ x, y, z }`. */
function unitOf(direction: Point3d): Point3d | null {
  const length = isPoint3d(direction) ? Math.hypot(direction.x, direction.y, direction.z) : 0
  if (!(length > 0) || !Number.isFinite(length)) return null
  return { x: direction.x / length, y: direction.y / length, z: direction.z / length }
}

const isReach = (maxDistance: number): boolean => maxDistance >= 0 && Number.isFinite(maxDistance)

/** The public form of a world hit. */
const hitOf = ({ record, distance, point, normal }: WorldRayHit): RayHit3d => ({ entity: record.entity, collider: record.collider, distance, point, normal })

/** The farthest a nearest query looks: its `maxDistance`, or no limit. */
const rangeOf = (filter: NearestFilter): number => filter?.maxDistance ?? Infinity

/** What a nearest query measures against: a place, the shared filter and the farthest it looks. */
interface NearestSearch {
  at: Point3d
  filter: NearestFilter
  maxDistance: number
}

/** The 3D forms of `game.query` (ADR 0015's domains kept): `ray` reads solids, `area` and `point` read sensors (`area` every collider on request), `nearest` reads transforms. */
export class SpatialQuery3d {
  constructor(
    private readonly game: Game,
    private readonly rules: EntityRules,
  ) {}

  /** `direction` need not be a unit vector; `maxDistance` is in world units. */
  ray(aim: { origin: Point3d; direction: Point3d }, maxDistance: number, filter?: Filter): RayHit3d | null {
    const { origin, direction } = aim
    const world = this.worldNow()
    const unit = unitOf(direction)
    if (!world || !isPoint3d(origin) || !unit || !isReach(maxDistance)) return null
    const hits = worldRayHits(world, { origin, direction: unit, maxDistance }, (record) => this.eligible(record, filter, false))
    // The user's `where` runs here, outside Rapier's borrow of the world: the first hit it keeps wins.
    const seen = new Set<Entity>()
    const hit = hits.find(({ record: { entity } }) => {
      if (seen.has(entity)) return false
      seen.add(entity)
      return this.wanted(entity, filter)
    })
    return hit ? hitOf(hit) : null
  }

  /**
   * Sweeps a box or sphere along `direction` (any length) for `maxDistance`
   * world units: the first solid collider it meets, sensors never blocking it,
   * as `ray` reads them (issue #208). Rapier answers only the nearest, so a
   * hit `where` turns down is set aside and the sweep runs again past it.
   */
  cast(volume: CastVolume3d, aim: { direction: Point3d; maxDistance: number }, filter?: Filter): RayHit3d | null {
    const world = this.worldNow()
    const direction = unitOf(aim.direction)
    if (!world || !isVolume3d(volume) || !direction || !isReach(aim.maxDistance)) return null
    const declined = new Set<Entity>()
    const sweep = { volume, direction, maxDistance: aim.maxDistance }
    for (;;) {
      const hit = worldShapeCast(world, sweep, (record) => !declined.has(record.entity) && this.eligible(record, filter, false))
      if (!hit) return null
      if (this.wanted(hit.record.entity, filter)) return hitOf(hit)
      declined.add(hit.record.entity)
    }
  }

  area(volume: QueryVolume3d, filter?: Filter): Entity[] {
    const world = this.worldNow()
    if (!world || !isVolume3d(volume)) return []
    const domain = volume.colliders === 'all' ? 'all' : true
    return this.inEntityOrder(recordsInVolume(world, volume, (record) => this.eligible(record, filter, domain)), filter)
  }

  point(at: Point3d, filter?: Filter): Entity[] {
    const world = this.worldNow()
    if (!world || !isPoint3d(at)) return []
    return this.inEntityOrder(recordsAtPoint(world, at, (record) => this.eligible(record, filter, true)), filter)
  }

  nearest(at: Point3d, filter?: NearestFilter): Entity | null {
    const maxDistance = rangeOf(filter)
    if (!isPoint3d(at) || !(maxDistance >= 0)) return null
    let best: { entity: Entity; distance: number } | null = null
    for (const entity of this.game.entities) {
      const distance = this.distanceIfEligible(entity, { at, filter, maxDistance })
      if (distance !== null && (best === null || distance < best.distance)) best = { entity, distance }
    }
    return best?.entity ?? null
  }

  /** How far the entity is from the search, when it is alive, passes the filter and lies within range. */
  private distanceIfEligible(entity: Entity, { at, filter, maxDistance }: NearestSearch): number | null {
    if (!entity.alive || !this.rules.matchesCommon(entity, filter)) return null
    const { x, y, z } = entity.position
    const distance = Math.hypot(x - at.x, y - at.y, z - at.z)
    if (Number.isNaN(distance) || distance > maxDistance) return null
    return filter?.where && !filter.where(entity, { distance }) ? null : distance
  }

  /** The live world with its query structure current, or null while there is none. */
  private worldNow(): PhysicsWorld | null {
    const world = this.game.physics.world
    world?.refreshQueries()
    return world
  }

  /**
   * A live entity's collider the query domain reads (solids for a ray, sensors
   * for area and point) that passes the structural filter. Runs inside
   * Rapier's callback, so it reads the record and nothing else.
   */
  private eligible(record: BodyRecord, filter: Filter, sensors: boolean | 'all'): boolean {
    const inDomain = sensors === 'all' || record.sensor === sensors
    return inDomain && record.entity.alive && this.rules.matchesCommon(record.entity, filter)
  }

  /** The user's `where`, run after Rapier has answered: it may throw, spawn or destroy without the world mid-query. */
  private wanted(entity: Entity, filter: Filter): boolean {
    return entity.alive && (!filter?.where || filter.where(entity))
  }

  /** The entities of the records that pass `where`, once each, in the order they were spawned. */
  private inEntityOrder(records: readonly BodyRecord[], filter: Filter): Entity[] {
    const candidates = new Set(records.map(({ entity }) => entity))
    const found = new Set([...candidates].filter((entity) => this.wanted(entity, filter)))
    return this.game.entities.filter((entity) => found.has(entity))
  }
}
