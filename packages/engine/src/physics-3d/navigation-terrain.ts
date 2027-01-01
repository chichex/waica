import { Box3, Matrix4, Quaternion, Vector3 } from 'three/webgpu'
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
  box: boolean
}

// Each search slot pays for at most this many extra candidate visits, sweeps
// and clearance/transition probes, regardless of the height of the level.
const TERRAIN_WORK = 65536
const PAD = 0.01
const DOWN = { x: 0, y: -1, z: 0 }
const UP = { x: 0, y: 1, z: 0 }
const STILL = { x: 0, y: 0, z: 0 }
const IDENTITY = { ...STILL, w: 1 }

interface Column {
  x: number
  z: number
  side: number
}

function coversColumn({ min, max }: Box3, { x, z, side }: Column): boolean {
  const half = side / 2 + PAD
  return x + half >= min.x && x - half <= max.x && z + half >= min.z && z - half <= max.z
}

interface SupportHit {
  y: number
  normal: Point3d
  /** Two contacts on the same horizontal convex face have support in between. */
  flatShape?: number
}

interface BodyRoom {
  height: number
  maxSlope: number
}

interface LayerSearch extends BodyRoom {
  R: RapierModule
  openAbove: (surface: Point3d) => boolean
}

/** A plan's view of the live fixed shapes. No terrain samples are kept between plans. */
export class NavigationTerrain {
  readonly layered: boolean
  private left = TERRAIN_WORK
  private readonly shapes = new Map<number, LevelShape>()
  private minY = Infinity
  private maxY = -Infinity

  constructor(private readonly world: PhysicsWorld, body: BodyRoom) {
    world.refreshQueries()
    this.collect()
    this.layered = this.hasLayers(body)
  }

  get exhausted(): boolean { return this.left <= 0 }

  spend(): boolean {
    if (this.exhausted) return false
    this.left -= 1
    return true
  }

  /** One contact per overlapping shape, searched from above its live bounds, never from the mover's or the goal's height. */
  supports({ x, z, side }: Column): SupportHit[] {
    const half = side / 2
    if (!(half > 0) || ![x, z, half].every(finitePhysicsNumber) || !this.spend() || this.shapes.size === 0) return []
    const y = (this.maxY + this.minY) / 2
    const candidates: LevelShape[] = []
    this.world.raw.collidersWithAabbIntersectingAabb({ x, y, z }, { x: half, y: this.maxY - y + PAD, z: half }, (collider) => {
      if (!this.spend()) return false
      const shape = this.shapes.get(collider.handle)
      if (shape && coversColumn(shape.bounds, { x, z, side })) candidates.push(shape)
      return true
    })
    const slab = new this.world.R.Cuboid(half, PAD, half)
    return candidates.flatMap((shape) => this.spend() ? sweepDown(shape, { x, z, slab }) : [])
  }

  /** The first thing in the body's headroom, null if clear or undefined if it cannot be tested. */
  headroom(centre: Point3d, sideways: number, depth: number): Point3d | null | undefined {
    if (!(sideways > 0 && depth > 0) || ![centre.x, centre.y, centre.z, sideways, depth].every(finitePhysicsNumber)) return undefined
    const volume = { shape: 'box' as const, center: centre, size: { x: sideways, y: 2 * PAD, z: sideways } }
    const hit = this.cast({ volume, direction: DOWN, maxDistance: depth })
    return hit ? { ...hit.point, y: centre.y - PAD - hit.distance } : hit
  }

  /** Fast path across one convex floor: only the body above step height needs a sweep. */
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

  private collect(): void {
    for (const entry of this.world.fixedNavigationShapes()) {
      if (!this.spend()) break
      if (!entry) continue
      const { bounds, collider } = entry
      this.shapes.set(collider.handle, entry)
      this.minY = Math.min(this.minY, bounds.min.y)
      this.maxY = Math.max(this.maxY, bounds.max.y)
    }
  }

  private hasLayers(body: BodyRoom): boolean {
    // Sorting by X lets the pair check stop at the end of each shape, even in
    // a scene with many disconnected pieces. The budget also covers dense overlaps.
    const shapes = [...this.shapes.values()].sort((a, b) => a.bounds.min.x - b.bounds.min.x)
    const search: LayerSearch = {
      ...body,
      R: this.world.R,
      openAbove: (surface) => body.height <= 2 * PAD || this.headroom({ ...surface, y: surface.y + body.height }, PAD, body.height - 2 * PAD) === null,
    }
    for (const [index, a] of shapes.entries()) {
      for (let i = index + 1; i < shapes.length; i += 1) {
        const b = shapes[i]
        if (!b || b.bounds.min.x >= a.bounds.max.x) break
        if (!this.spend()) return false
        if (separateSupports(search, [a, b])) return true
      }
    }
    return false
  }
}

const finitePhysicsNumber = (value: number): boolean => Number.isFinite(Math.fround(value))

/** Bounds at the collider's live pose, not its entity's possibly different transform. */
export function liveNavigationShape(collider: RapierCollider, local: Box3, R: RapierModule): LevelShape | undefined {
  const q = collider.rotation()
  const at = collider.translation()
  const bounds = local.clone()
  if (q.x === 0 && q.y === 0 && q.z === 0) bounds.translate(new Vector3().copy(at))
  else bounds.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().copy(q)).setPosition(at.x, at.y, at.z))
  if (![...bounds.min, ...bounds.max].every(finitePhysicsNumber)) return undefined
  const box = q.x === 0 && q.z === 0 && collider.shapeType() === R.ShapeType.Cuboid
  return { collider, bounds, box }
}

interface SlabAt {
  x: number
  z: number
  slab: InstanceType<RapierModule['Cuboid']>
}

function sweepDown({ collider, bounds, box }: LevelShape, { x, z, slab }: SlabAt): SupportHit[] {
  const y = bounds.max.y + 2 * PAD
  const depth = y - bounds.min.y + PAD
  if (!finitePhysicsNumber(depth) || !finitePhysicsNumber(y)) return []
  const hit = collider.castShape(STILL, slab, { x, y, z }, IDENTITY, DOWN, 0, depth, true)
  if (!hit || hit.time_of_impact <= 0) return []
  const normal = new Vector3().copy(hit.normal1).applyQuaternion(collider.rotation())
  const flatShape = box && normal.y >= 1 - 1e-6 ? collider.handle : undefined
  return [{ y: y - PAD - hit.time_of_impact, normal, flatShape }]
}

function separateSupports(search: LayerSearch, [a, b]: [LevelShape, LevelShape]): boolean {
  const left = Math.max(a.bounds.min.x, b.bounds.min.x)
  const right = Math.min(a.bounds.max.x, b.bounds.max.x)
  const near = Math.max(a.bounds.min.z, b.bounds.min.z)
  const far = Math.min(a.bounds.max.z, b.bounds.max.z)
  if (right <= left || far <= near) return false
  if (a.box && b.box && !gapBetweenBoxes([a.bounds, b.bounds], search.height)) return false
  const depth = Math.max(a.bounds.max.y, b.bounds.max.y) - Math.min(a.bounds.min.y, b.bounds.min.y) + 2 * PAD
  if (depth < search.height || !finitePhysicsNumber(depth)) return false
  const y = Math.max(a.bounds.max.y, b.bounds.max.y) + 2 * PAD
  const normalY = Math.cos(search.maxSlope * Math.PI / 180)
  // Probe the shared footprint, not just the AABB's vertical overlap: the
  // top of a box that stands *on* the floor does not make the floor beneath it exposed.
  const probe = { ...search, depth, normalY }
  return [0.5, 0.1, 0.9].some((t) => separateAt(probe, [a.collider, b.collider], { x: left + (right - left) * t, y, z: near + (far - near) * t }))
}

function gapBetweenBoxes([a, b]: [Box3, Box3], height: number): boolean {
  return Math.max(b.min.y - a.max.y, a.min.y - b.max.y) >= height
}

type OverlapProbe = LayerSearch & { depth: number; normalY: number }

function separateAt({ R, depth, normalY, height, openAbove }: OverlapProbe, [a, b]: [RapierCollider, RapierCollider], top: Point3d): boolean {
  const ray = new R.Ray(top, DOWN)
  const first = a.castRayAndGetNormal(ray, depth, true)
  const second = b.castRayAndGetNormal(ray, depth, true)
  if (!first || !second || Math.min(first.normal.y, second.normal.y) < normalY) return false
  if (Math.abs(first.timeOfImpact - second.timeOfImpact) < height) return false
  const [upper, lower] = first.timeOfImpact < second.timeOfImpact ? [a, second] : [b, first]
  const surface = { ...top, y: top.y - lower.timeOfImpact }
  return upper.castRay(new R.Ray({ ...surface, y: surface.y + PAD }, UP), height - PAD, true) < 0 && openAbove(surface)
}
