import type { BodyRecord } from './body-sync.js'
import type { PhysicsWorld } from './physics-world.js'
import type { RapierCollider } from './rapier-module.js'

/** A point or a direction in world space, as `game.query` takes and returns it. */
export interface Point3d {
  x: number
  y: number
  z: number
}

/**
 * Which colliders `game.query.area` reads: the sensors (the default, ADR
 * 0015's trigger domain) or every collider, solid ones included — what a
 * melee strike hits (issue #181).
 */
export type QueryColliders3d = 'sensors' | 'all'

/** A box or sphere `game.query.cast` sweeps through the solid colliders; a box may turn by `yaw` degrees about +y. */
export type CastVolume3d = { shape: 'box'; center: Point3d; size: Point3d; yaw?: number } | { shape: 'sphere'; center: Point3d; radius: number }

/** A volume `game.query.area` tests colliders against; a box may turn by `yaw` degrees about +y. */
export type QueryVolume3d = CastVolume3d & { colliders?: QueryColliders3d }

/** One body a ray reaches: whose it is, how far, where and which way its surface faces. */
export interface WorldRayHit {
  record: BodyRecord
  distance: number
  point: Point3d
  normal: Point3d
}

/** The rotation of a box turned `yaw` degrees about +y (none for a sphere or an unturned box). */
function rotationOf(volume: CastVolume3d): { x: number; y: number; z: number; w: number } {
  const half = volume.shape === 'box' ? ((volume.yaw ?? 0) * Math.PI) / 360 : 0
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }
}

/** The Rapier shape of a query volume: a cuboid of half its size, or a ball. */
function shapeOf(R: PhysicsWorld['R'], volume: CastVolume3d) {
  return volume.shape === 'box' ? new R.Cuboid(volume.size.x / 2, volume.size.y / 2, volume.size.z / 2) : new R.Ball(volume.radius)
}

/**
 * Rapier's predicate for a query: only colliders whose body record `accepts`.
 * It runs inside Rapier's borrow of the world, so `accepts` must be a plain
 * read of the record (the domain, liveness, the structural filter); game code
 * such as a `where` predicate runs afterwards, on the collected records.
 */
function accepting(world: PhysicsWorld, accepts: (record: BodyRecord) => boolean): (collider: RapierCollider) => boolean {
  return (collider) => {
    const record = world.recordOfCollider(collider.handle)
    return record !== undefined && accepts(record)
  }
}

/**
 * Every body along a ray whose record `accepts`, nearest first, each where the
 * ray meets the nearest of its shapes.
 * `direction` is a unit vector, so the distance is in world units; an origin
 * inside a collider hits it at distance 0.
 */
export function worldRayHits(
  world: PhysicsWorld,
  ray: { origin: Point3d; direction: Point3d; maxDistance: number },
  accepts: (record: BodyRecord) => boolean,
): WorldRayHit[] {
  const { R, raw } = world
  const { origin, direction } = ray
  const hits: WorldRayHit[] = []
  raw.intersectionsWithRay(
    new R.Ray(origin, direction),
    ray.maxDistance,
    true,
    (hit) => {
      const record = world.recordOfCollider(hit.collider.handle)
      const distance = hit.timeOfImpact
      if (record) {
        hits.push({
          record,
          distance,
          point: { x: origin.x + direction.x * distance, y: origin.y + direction.y * distance, z: origin.z + direction.z * distance },
          normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
        })
      }
      return true
    },
    undefined,
    undefined,
    undefined,
    undefined,
    accepting(world, accepts),
  )
  const reached = new Set<BodyRecord>()
  return hits.sort((a, b) => a.distance - b.distance).filter(({ record }) => !reached.has(record) && reached.add(record))
}

/**
 * The first collider whose record `accepts` that the volume meets when swept
 * `maxDistance` along `direction`, a unit vector, so the distance is in world
 * units: the point lies on that collider and the normal is its outward one
 * there. A volume that starts inside a collider meets it at distance 0.
 */
export function worldShapeCast(
  world: PhysicsWorld,
  sweep: { volume: CastVolume3d; direction: Point3d; maxDistance: number },
  accepts: (record: BodyRecord) => boolean,
): WorldRayHit | null {
  const { volume, direction, maxDistance } = sweep
  const { raw, R } = world
  const shape = shapeOf(R, volume)
  const hit = raw.castShape(volume.center, rotationOf(volume), direction, shape, 0, maxDistance, true, undefined, undefined, undefined, undefined, accepting(world, accepts))
  const record = hit ? world.recordOfCollider(hit.collider.handle) : undefined
  if (!hit || !record) return null
  const { witness1: point, normal1: normal } = hit
  return { record, distance: hit.time_of_impact, point: { x: point.x, y: point.y, z: point.z }, normal: { x: normal.x, y: normal.y, z: normal.z } }
}

/** Every record that `accepts` with a shape that intersects the volume, once each. */
export function recordsInVolume(world: PhysicsWorld, volume: QueryVolume3d, accepts: (record: BodyRecord) => boolean): BodyRecord[] {
  const found = new Set<BodyRecord>()
  world.raw.intersectionsWithShape(
    volume.center,
    rotationOf(volume),
    shapeOf(world.R, volume),
    (collider) => {
      const record = world.recordOfCollider(collider.handle)
      if (record) found.add(record)
      return true
    },
    undefined,
    undefined,
    undefined,
    undefined,
    accepting(world, accepts),
  )
  return [...found]
}

/** Every record that `accepts` with a shape that contains the point, once each. */
export function recordsAtPoint(world: PhysicsWorld, at: Point3d, accepts: (record: BodyRecord) => boolean): BodyRecord[] {
  const found = new Set<BodyRecord>()
  world.raw.intersectionsWithPoint(
    at,
    (collider) => {
      const record = world.recordOfCollider(collider.handle)
      if (record) found.add(record)
      return true
    },
    undefined,
    undefined,
    undefined,
    undefined,
    accepting(world, accepts),
  )
  return [...found]
}
