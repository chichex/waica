import { RigidBody, SIMULATION_STEP, type Entity, type Game, type Point3d } from '@waica/engine'
import type { PlanarVelocity } from './knockback-3d.js'
import type { NavigationAgent3d, NavigationOptions3d } from './navigation-grid-3d.js'
import type { NavigationLayers3d } from './navigation-layers-3d.js'
import type { GridCell, NavigationGrid } from './navigation-grid.js'
import type { Foothold } from './route-3d.js'

const HEIGHT_SLACK = 0.002
const DT = SIMULATION_STEP

export interface ManeuverLimits3d {
  dropHeight?: number
  jumpHeight?: number
  jumpDistance?: number
}

export const MANEUVER_PARAMS = {
  dropHeight: { label: 'Drop height (3D)', min: 0, step: 0.05 },
  jumpHeight: { label: 'Jump height (3D)', min: 0, step: 0.05 },
  jumpDistance: { label: 'Jump distance (3D)', min: 0, step: 0.05 },
}

const physical = (n: number): boolean => Number.isFinite(Math.fround(n))
function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Math.fround(value) > 0 && physical(value) ? value : undefined
}

export function maneuverLimits(options: NavigationOptions3d | undefined): ManeuverLimits3d | undefined {
  if (options?.multiFloor !== true) return undefined
  const dropHeight = positive(options.dropHeight)
  const jumpHeight = positive(options.jumpHeight)
  const jumpDistance = positive(options.jumpDistance)
  if (jumpHeight && jumpDistance) return { dropHeight, jumpHeight, jumpDistance }
  return dropHeight ? { dropHeight } : undefined
}

export interface ManeuverContext3d {
  entity: Entity
  limits: ManeuverLimits3d
  speed: number
}

interface Flight {
  from: Foothold
  to: Foothold
  source: number
  landing: number
  velocity: PlanarVelocity
  advanceSteps: number
  gravity: number
  snap: number
}

export type Maneuver3d = Flight & ({ kind: 'drop' } | { kind: 'jump'; launchSpeed: number })

type Terrain = ReturnType<NonNullable<Game['physics']['world']>['navigationTerrain']>
type BodyProbe = NonNullable<ReturnType<Terrain['maneuverProbe']>>

interface Profile {
  agent: NavigationAgent3d
  body: BodyProbe
  gravity: number
  snap: number
}

interface Lane {
  from: Foothold
  to: Foothold
  source: number
  landing: number
}

/** The flight verifier uses the same body, gravity and fixed step as the character controller. */
export class NavigationManeuvers3d {
  constructor(private readonly terrain: Terrain, private readonly profile: Profile, private readonly context: ManeuverContext3d) {}

  /** Visits one Chebyshev ring at a time. A* interleaves distant rings with cheaper walks. */
  edges(grid: NavigationGrid, layers: NavigationLayers3d, from: GridCell) {
    const { jumpDistance, dropHeight } = this.context.limits
    const size = grid.spec.cellSize
    // The landing centre needs room to get the whole footprint past the ledge.
    const dropRange = dropHeight ? this.profile.agent.radius + 2 * size : 0
    const range = Math.max(dropRange, jumpDistance ?? 0)
    const maxRing = Math.min(Math.floor(range / size), Math.max(from.column, from.row, grid.columns - 1 - from.column, grid.rows - 1 - from.row))
    const source = nodeAt(grid, layers, from)
    if (!source) return undefined
    const start = this.supportAt(source)
    if (start === undefined) return undefined
    return {
      maxRing,
      atRing: (ring: number) => this.ringEdges({ grid, layers, source, start }, { cell: from, ring, range, dropRange }),
    }
  }

  private *ringEdges(
    { grid, layers, source, start }: { grid: NavigationGrid; layers: NavigationLayers3d; source: Foothold; start: number },
    { cell, ring, range, dropRange }: { cell: GridCell; ring: number; range: number; dropRange: number },
  ) {
    for (const column of ringColumns(grid, cell, ring)) {
      if (!this.terrain.spend()) return
      const length = Math.hypot(column.column - cell.column, column.row - cell.row) * grid.spec.cellSize
      if (length > range) continue
      for (const next of layers.levelsAt(column)) {
        if (!this.terrain.spend()) return
        const to = nodeAt(grid, layers, next)
        if (!to) continue
        const action = this.check(layers, { from: source, to, source: start }, { length, dropRange })
        if (action && !this.terrain.exhausted) yield { cell: next, action }
      }
    }
  }

  private check(layers: NavigationLayers3d, ends: Omit<Lane, 'landing'>, span: { length: number; dropRange: number }): Maneuver3d | undefined {
    const { from, to } = ends
    const kind = this.crossing(to.feet - from.feet, span)
    if (!kind || layers.walkBeforeManeuver(from, to) || this.terrain.exhausted) return undefined
    const landing = this.supportAt(to)
    if (landing === undefined) return undefined
    const lane = { ...ends, landing }
    return kind === 'drop' ? this.drop(lane, span.length) : this.jump(lane, this.context.limits.jumpHeight ?? 0)
  }

  private crossing(rise: number, { length, dropRange }: { length: number; dropRange: number }): Maneuver3d['kind'] | undefined {
    const { dropHeight = 0, jumpHeight = 0, jumpDistance = 0 } = this.context.limits
    if (-rise > this.profile.agent.stepHeight + HEIGHT_SLACK) {
      return length <= dropRange && -rise <= dropHeight + HEIGHT_SLACK ? 'drop' : undefined
    }
    return length <= jumpDistance && rise <= jumpHeight ? 'jump' : undefined
  }

  private supportAt(point: Foothold): number | undefined {
    const { body } = this.profile
    const at = bodyAt(this.profile, point, body.restGap)
    const contact = body.ground(at)
    if (!contact?.ground || !contact.fixed || Math.abs(contact.gap - body.restGap) > HEIGHT_SLACK) return undefined
    return body.clear(at) ? contact.shape : undefined
  }

  private drop(lane: Lane, length: number): Maneuver3d | undefined {
    const speed = positive(this.context.speed)
    if (!speed) return undefined
    const advanceSteps = Math.ceil(length / (DT * speed))
    const velocity = velocityOver(lane, advanceSteps)
    if (!velocity) return undefined
    if (!verifyDrop(this.profile, lane, advanceSteps)) return undefined
    return { ...lane, kind: 'drop', velocity, advanceSteps, gravity: this.profile.gravity, snap: this.profile.snap }
  }

  private jump(lane: Lane, limit: number): Maneuver3d | undefined {
    // A limit is not a required rise: a lower hop can get under a lintel.
    const low = Math.min(limit, Math.max(0.25, lane.to.feet - lane.from.feet + 0.2))
    const [first, second] = limit <= 2 ? [limit, low] : [low, limit]
    return this.jumpAtHeight(lane, first) ?? (second === first || this.terrain.exhausted ? undefined : this.jumpAtHeight(lane, second))
  }

  private jumpAtHeight(lane: Lane, apex: number): Maneuver3d | undefined {
    const rise = lane.to.feet - lane.from.feet
    const { gravity } = this.profile
    // Semi-implicit Euler: y(n) = v*n*dt - g*dt²*n*(n+1)/2.
    const duration = Math.floor((Math.sqrt(2 * apex / gravity) + Math.sqrt(2 * (apex - rise) / gravity)) / DT)
    const launchSpeed = rise / (duration * DT) + gravity * DT * (duration + 1) / 2
    const velocity = velocityOver(lane, duration)
    if (!velocity || !positive(launchSpeed) || launchSpeed <= gravity * DT) return undefined
    if (!verifyJump(this.profile, lane, { duration, launchSpeed, apex })) return undefined
    return { ...lane, kind: 'jump', velocity, advanceSteps: duration, launchSpeed, gravity, snap: this.profile.snap }
  }
}

export function navigationManeuvers(terrain: Terrain, agent: NavigationAgent3d, context: ManeuverContext3d): NavigationManeuvers3d | undefined {
  const { entity } = context
  const world = entity.game.physics.world
  const rigid = entity.get(RigidBody)
  if (!world || !rigid || !onFixedSupport(entity)) return undefined
  const gravity = positive(-world.gravity[1] * rigid.gravityScale)
  const body = terrain.maneuverProbe(entity)
  if (!body || gravity === undefined || !physical(rigid.snapDistance)) return undefined
  return new NavigationManeuvers3d(terrain, { agent, body, gravity, snap: rigid.snapDistance }, context)
}

function onFixedSupport(entity: Entity): boolean {
  const world = entity.game.physics.world
  const support = world?.navigationSupportOf(entity)
  return support !== undefined && world?.fixedNavigationSupport(support) === true
}

/** Clip the ring to the existing search window without visiting its interior. */
function* ringColumns(grid: NavigationGrid, cell: GridCell, ring: number): Iterable<GridCell> {
  const left = cell.column - ring
  const right = cell.column + ring
  const top = cell.row - ring
  const bottom = cell.row + ring
  const span = { left: Math.max(0, left), right: Math.min(grid.columns - 1, right) }
  if (top >= 0) yield* ringRow(top, span)
  if (left >= 0 || right < grid.columns) {
    for (let row = Math.max(0, top + 1); row <= Math.min(grid.rows - 1, bottom - 1); row += 1) {
      if (left >= 0) yield { column: left, row }
      if (right < grid.columns) yield { column: right, row }
    }
  }
  if (bottom < grid.rows) yield* ringRow(bottom, span)
}

function* ringRow(row: number, { left, right }: { left: number; right: number }): Iterable<GridCell> {
  for (let column = left; column <= right; column += 1) yield { column, row }
}

function nodeAt(grid: NavigationGrid, layers: NavigationLayers3d, cell: GridCell): Foothold | null {
  const center = grid.cellCenter(cell)
  const feet = layers.groundOf(cell)
  return center && feet !== null ? { ...center, feet } : null
}

function velocityOver({ from, to }: Lane, steps: number): PlanarVelocity | undefined {
  if (!Number.isSafeInteger(steps) || steps < 1) return undefined
  const velocity = { x: (to.x - from.x) / (steps * DT), z: (to.y - from.y) / (steps * DT) }
  return physical(velocity.x) && physical(velocity.z) ? velocity : undefined
}

function bodyAt({ agent }: Profile, point: Foothold, gap: number): Point3d {
  return { x: point.x, y: point.feet - agent.feet + gap, z: point.y }
}

function atFraction(lane: Lane, fraction: number, feet: number): Foothold {
  const { from, to } = lane
  return { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction, feet }
}

function verifyJump(profile: Profile, lane: Lane, { duration, launchSpeed, apex }: { duration: number; launchSpeed: number; apex: number }): boolean {
  const { body, gravity } = profile
  for (let i = 1; i <= duration; i += 1) {
    const rise = i * DT * (launchSpeed - gravity * DT * (i + 1) / 2)
    if (rise > apex || !body.clear(bodyAt(profile, atFraction(lane, i / duration, lane.from.feet + rise), body.restGap))) return false
  }
  return true
}

/** Walk at take-off height until the footprint leaves its support, then integrate the fall. */
function verifyDrop(profile: Profile, lane: Lane, advanceSteps: number): boolean {
  const { body, gravity } = profile
  let vy = 0
  let feet = lane.from.feet
  let footing = true
  for (let i = 1; ; i += 1) {
    const point = atFraction(lane, Math.min(i / advanceSteps, 1), feet + vy * DT)
    const sample = dropSample(profile, point, footing)
    if (!sample || sample.feet < lane.to.feet - body.groundReach) return false
    feet = sample.feet
    footing = sample.footing
    vy = sample.support === undefined ? vy - gravity * DT : 0
    const result = dropProgress(lane, sample, i >= advanceSteps)
    if (result === 'landed') return true
    if (result === 'blocked') return false
  }
}

interface DropSample {
  feet: number
  footing: boolean
  support?: number
}

function dropSample(profile: Profile, point: Foothold, footing: boolean): DropSample | undefined {
  const { body, snap } = profile
  const at = bodyAt(profile, point, body.restGap)
  const ground = body.ground(at)
  if (ground === undefined) return undefined
  const rawGap = ground?.gap ?? Infinity
  const adjustment = dropRest(rawGap, body.restGap, footing ? snap : 0)
  at.y += adjustment
  if (!body.clear(at)) return undefined
  const gap = rawGap + adjustment
  const support = ground?.ground && gap <= body.groundReach ? ground.shape : undefined
  return { feet: point.feet + adjustment, footing: gap <= body.footingReach, support }
}

function dropRest(gap: number, restGap: number, snap: number): number {
  return gap - restGap <= snap ? restGap - gap : 0
}

function dropProgress(lane: Lane, sample: DropSample, stopped: boolean): 'landed' | 'blocked' | 'advance' {
  if (sample.support === undefined) return 'advance'
  const landed = sample.support === lane.landing && Math.abs(sample.feet - lane.to.feet) <= 0.04
  if (landed) return stopped ? 'landed' : 'advance'
  return sample.support === lane.source && !stopped ? 'advance' : 'blocked'
}
