import { Box3, Matrix4, Quaternion, Vector3 } from 'three/webgpu'
import type { Entity } from '../entity.js'
import type { BodyRecord } from './body-sync.js'
import { FOOTING_REACH, GROUND_PROBE, REST_GAP } from './character-controller.js'
import type { PhysicsWorld } from './physics-world.js'
import type { RapierCollider, RapierColliderDesc, RapierModule } from './rapier-module.js'
import { worldShapeCast, type CastVolume3d, type Point3d, type WorldRayHit } from './world-queries.js'

/** Local bounds of the shape Rapier was built with, including the actual scaled vertices of a Model. */
export function navigationBounds(R: RapierModule, { shape }: RapierColliderDesc): Box3 {
  if (shape instanceof R.TriMesh || shape instanceof R.ConvexPolyhedron) return new Box3().setFromArray(shape.vertices)
  const half = halfSizes(R, shape)
  return new Box3(half.clone().negate(), half)
}

function halfSizes(R: RapierModule, shape: RapierColliderDesc['shape']): Vector3 {
  if (shape instanceof R.Cuboid) return new Vector3().copy(shape.halfExtents)
  if (shape instanceof R.Ball) return new Vector3().setScalar(shape.radius)
  if (shape instanceof R.Cylinder) return new Vector3(shape.radius, shape.halfHeight, shape.radius)
  if (shape instanceof R.Capsule) return new Vector3(shape.radius, shape.halfHeight + shape.radius, shape.radius)
  throw new Error('Unknown fixed Collider shape for navigation')
}

export interface LevelShape {
  collider: RapierCollider
  bounds: Box3
  flatBox: boolean
}

type LevelPose = { descs: BodyRecord['descs']; pose: string }

function shapePose(shape: RapierCollider): string {
  if (!shape.isEnabled()) return 'off'
  const position = shape.translationWrtParent()
  const rotation = shape.rotationWrtParent()
  return [position?.x, position?.y, position?.z, rotation?.x, rotation?.y, rotation?.z, rotation?.w].join(',')
}

function levelPose(record: BodyRecord): LevelPose {
  const { x, y, z } = record.body.translation()
  const q = record.body.rotation()
  return { descs: record.descs, pose: [x, y, z, q.x, q.y, q.z, q.w, ...record.shapes.map(shapePose)].join(';') }
}

/** The fixed geometry shared by navigation searches, independent of any particular plan. */
export class NavigationLevel {
  private readonly localBounds = new WeakMap<BodyRecord, readonly Box3[]>()
  private poses = new Map<Entity, LevelPose>()
  revision = {}

  shape(R: RapierModule, collider: RapierCollider, { record, index }: { record: BodyRecord; index: number }): LevelShape | undefined {
    if (!record.terrain || !record.entity.alive || !record.body.isEnabled() || !collider.isEnabled() || collider.isSensor()) return undefined
    let bounds = this.localBounds.get(record)
    if (!bounds) this.localBounds.set(record, (bounds = record.descs.colliders.map((desc) => navigationBounds(R, desc))))
    const local = bounds[index]
    return local && liveNavigationShape(collider, local, R)
  }

  /** Reports whether a solid's effective Rapier pose or shape changed. Does not move any body. */
  update(records: Iterable<BodyRecord>): boolean {
    const poses = new Map<Entity, LevelPose>()
    for (const record of records) {
      if (record.kind !== 'fixed' || record.sensor || !record.body.isEnabled()) continue
      poses.set(record.entity, levelPose(record))
    }
    const changed = poses.size !== this.poses.size || [...poses].some(([entity, { descs, pose }]) => {
      const previous = this.poses.get(entity)
      return previous?.descs !== descs || previous.pose !== pose
    })
    if (changed) {
      this.poses = poses
      this.revision = {}
    }
    return changed
  }
}

// Each search slot pays for at most this many extra candidate visits and probes.
const TERRAIN_WORK = 65536
const MAX_HEIGHT = 3.4028234663852886e38 // Rapier coordinates are float32.
const PAD = 0.01
const DOWN = { x: 0, y: -1, z: 0 }
const STILL = { x: 0, y: 0, z: 0 }
const IDENTITY = { ...STILL, w: 1 }

interface Column {
  x: number
  z: number
  side: number
}

interface SupportHit {
  y: number
  normal: Point3d
  shape: number
  /** Two contacts on the same horizontal box face have support in between. */
  flatShape?: number
}

/** A plan's view of the live fixed shapes. Only sampled columns read the broad phase. */
export class NavigationTerrain {
  private left = TERRAIN_WORK
  private readonly shapes = new Map<number, LevelShape | undefined>()

  constructor(private readonly world: PhysicsWorld) {}

  get exhausted(): boolean { return this.left <= 0 }

  /** @internal Charge even for a candidate or trajectory sample that needs no broad-phase query. */
  spend(units = 1): boolean {
    if (this.left < units) {
      this.left = 0
      return false
    }
    this.left -= units
    return true
  }

  /** One downward contact per shape in the column, independent of either end's height. */
  supports({ x, z, side }: Column): SupportHit[] {
    const half = side / 2
    if (!(half > 0) || ![x, z, half].every(finitePhysicsNumber) || !this.spend()) return []
    this.world.refreshQueries()
    const candidates: RapierCollider[] = []
    this.world.raw.collidersWithAabbIntersectingAabb({ x, y: 0, z }, { x: half, y: MAX_HEIGHT, z: half }, (collider) => {
      if (!this.spend()) return false
      candidates.push(collider)
      return true
    })
    const slab = new this.world.R.Cuboid(half, PAD, half)
    return candidates.flatMap((collider) => {
      if (this.exhausted) return []
      const shape = this.shapeOf(collider)
      return shape && this.spend() ? sweepDown(shape, { x, z, slab }) : []
    })
  }

  /** @internal Samples the mover's own physical shape at hypothetical body positions. */
  maneuverProbe(entity: Entity) {
    const record = this.world.recordOf(entity)
    if (!record || record.kind !== 'kinematic' || record.platform || record.sensor) return undefined
    return {
      restGap: REST_GAP,
      groundReach: GROUND_PROBE,
      footingReach: FOOTING_REACH,
      ground: (at: Point3d) => this.maneuverGround(record, at),
      clear: (at: Point3d) => this.maneuverClear(record, at),
    }
  }

  private maneuverGround(record: BodyRecord, at: Point3d) {
    if (!physicalPoint(at) || !this.spend()) return undefined
    const contact = this.world.navigationFooting(record, at)
    return contact && { ...contact, fixed: this.world.fixedNavigationSupport(contact.shape) }
  }

  private maneuverClear({ body, shape }: BodyRecord, at: Point3d): boolean {
    if (!physicalPoint(at) || !this.spend()) return false
    const origin = body.translation()
    const center = shape.translation()
    const position = { x: at.x + (center.x - origin.x), y: at.y + (center.y - origin.y), z: at.z + (center.z - origin.z) }
    if (!physicalPoint(position)) return false
    const { raw, R } = this.world
    let clear = true
    raw.intersectionsWithShape(position, shape.rotation(), shape.shape, () => { clear = false; return false },
      R.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, body, () => this.spend())
    return clear && !this.exhausted
  }

  private shapeOf(collider: RapierCollider): LevelShape | undefined {
    const { handle } = collider
    if (!this.shapes.has(handle)) this.shapes.set(handle, this.world.navigationShape(collider))
    return this.shapes.get(handle)
  }

  /** The first thing in the body's headroom, null if clear or undefined if it cannot be tested. */
  headroom(centre: Point3d, sideways: number, depth: number): Point3d | null | undefined {
    if (!(sideways > 0 && depth > 0) || ![centre.x, centre.y, centre.z, sideways, depth].every(finitePhysicsNumber)) return undefined
    const volume = { shape: 'box' as const, center: centre, size: { x: sideways, y: 2 * PAD, z: sideways } }
    const hit = this.cast({ volume, direction: DOWN, maxDistance: depth })
    return hit ? { ...hit.point, y: centre.y - PAD - hit.distance } : hit
  }

  /** Can a standing body cross the same flat face without changing height? */
  clearsSpan({ from, to }: { from: Point3d; to: Point3d }, size: Point3d): boolean {
    const dx = to.x - from.x
    const dz = to.z - from.z
    const maxDistance = Math.hypot(dx, dz)
    const volume = { shape: 'box' as const, center: from, size }
    if (size.y <= 0 || maxDistance <= 0 || ![size.y, from.y, maxDistance].every(finitePhysicsNumber)) return false
    return this.cast({ volume, direction: { x: dx / maxDistance, y: 0, z: dz / maxDistance }, maxDistance }) === null
  }

  private cast(sweep: { volume: CastVolume3d; direction: Point3d; maxDistance: number }): WorldRayHit | null | undefined {
    if (!this.spend()) return undefined
    const hit = worldShapeCast(this.world, sweep, (record) => record.kind === 'fixed' && !record.sensor && record.entity.alive && this.spend())
    return this.exhausted ? undefined : hit
  }
}

const finitePhysicsNumber = (value: number): boolean => Number.isFinite(Math.fround(value))
const physicalPoint = ({ x, y, z }: Point3d): boolean => [x, y, z].every(finitePhysicsNumber)

/** Bounds at the collider's live pose, not its entity's possibly different transform. */
export function liveNavigationShape(collider: RapierCollider, local: Box3, R: RapierModule): LevelShape | undefined {
  const q = collider.rotation()
  const at = collider.translation()
  const bounds = local.clone()
  if (q.x === 0 && q.y === 0 && q.z === 0) bounds.translate(new Vector3().copy(at))
  else bounds.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().copy(q)).setPosition(at.x, at.y, at.z))
  if (![...bounds.min, ...bounds.max].every(finitePhysicsNumber)) return undefined
  const flatBox = q.x === 0 && q.z === 0 && collider.shapeType() === R.ShapeType.Cuboid
  return { collider, bounds, flatBox }
}

interface SlabAt {
  x: number
  z: number
  slab: InstanceType<RapierModule['Cuboid']>
}

function sweepDown({ collider, bounds, flatBox }: LevelShape, { x, z, slab }: SlabAt): SupportHit[] {
  const y = bounds.max.y + 2 * PAD
  const depth = y - bounds.min.y + PAD
  if (!finitePhysicsNumber(depth) || !finitePhysicsNumber(y)) return []
  const hit = collider.castShape(STILL, slab, { x, y, z }, IDENTITY, DOWN, 0, depth, true)
  if (!hit || hit.time_of_impact <= 0) return []
  const normal = new Vector3().copy(hit.normal1).applyQuaternion(collider.rotation())
  const flatShape = flatBox && normal.y >= 1 - 1e-6 ? collider.handle : undefined
  return [{ y: y - PAD - hit.time_of_impact, normal, shape: collider.handle, flatShape }]
}
