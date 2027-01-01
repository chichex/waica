import {
  cellAt as gridCellAt,
  cellBounds as gridCellBounds,
  cellIndex,
  Collider,
  RigidBody,
  type CastVolume3d,
  type Entity,
  type Game,
  type Point3d,
  type RayHit3d,
  type SpatialQueryFilter,
  type TilemapGridSpec,
} from '@waica/engine'
import { modelColliderBounds } from './collider-centre.js'
import { MovingPlatform } from './moving-platform.js'
import { NavigationLayers3d } from './navigation-layers-3d.js'
import { navigationManeuvers, type ManeuverContext3d, type ManeuverLimits3d, type NavigationManeuvers3d } from './navigation-maneuvers-3d.js'
import type { GridCell, GridPoint, NavigationGrid } from './navigation-grid.js'

/** The side of a 3D Navigation Grid's square cells on the ground plane, in world units. */
export const NAVIGATION_CELL_3D = 0.5

/** How far past the mover and its goal a 3D Navigation Grid reaches, in world units: the room a detour has. */
export const NAVIGATION_MARGIN_3D = 6

/** Half the thickness of the slabs the grid sweeps down to find the ground and to clear a body. */
const SLAB = 0.01
/** Slack on a height comparison, for the float error of the sweeps. */
const HEIGHT_SLACK = 1e-3
const DOWN = { x: 0, y: -1, z: 0 }
const DEGREES = Math.PI / 180
/** Characters, crates and sensors do not count; moving platforms can still obstruct a walk. */
const CLEARANCE: SpatialQueryFilter = { without: [RigidBody] }
const SUPPORT: SpatialQueryFilter = { without: [RigidBody, MovingPlatform] }

/** What a 3D mover's body asks of the ground it walks on. */
export interface NavigationAgent3d {
  /** Half the width of its footprint on xz. */
  radius: number
  /** From its feet to its top. */
  height: number
  /** Where its feet are, from its entity's position up (negative below it). */
  feet: number
  /** The tallest step it climbs without jumping (its RigidBody's). */
  stepHeight: number
  /** The steepest slope it stands on, in degrees (its RigidBody's). */
  maxSlope: number
}

/** The footprint and height of a collider at its entity's scale, and where its bottom is from the entity's position up. */
interface BodyExtent {
  radius: number
  height: number
  bottom: number
}

/** The footprint radius and height of a collider with sizes of its own at the entity's scale, as the engine builds it. */
function sizedExtent(collider: Collider, { x: sx, y: sy, z: sz }: Point3d): Omit<BodyExtent, 'bottom'> | null {
  switch (collider.shape) {
    case 'mesh':
    case 'hull':
      return null
    case 'capsule':
    case 'cylinder':
      return { radius: collider.radius * Math.max(sx, sz), height: collider.height * sy }
    case 'sphere': {
      const radius = collider.radius * Math.max(sx, sy, sz)
      return { radius, height: 2 * radius }
    }
    case 'box':
      return { radius: Math.max(collider.size[0] * sx, collider.size[2] * sz) / 2, height: collider.size[1] * sy }
  }
}

/**
 * What a collider asks of the ground: from its own sizes, or from the box
 * around the shape it takes from its Model (issue #466). Null while that
 * Model has none. Its extra shapes do not count: a body walks with the
 * Collider's own alone (ADR 0072).
 */
function bodyExtent(entity: Entity, collider: Collider): BodyExtent | null {
  const scale = { x: Math.abs(entity.scale.x), y: Math.abs(entity.scale.y), z: Math.abs(entity.scale.z) }
  const sized = sizedExtent(collider, scale)
  if (sized) return { ...sized, bottom: collider.offset[1] * scale.y - sized.height / 2 }
  const bounds = modelColliderBounds(entity)
  if (!bounds) return null
  const { min, max } = bounds
  const radius = Math.max((max.x - min.x) * scale.x, (max.z - min.z) * scale.z) / 2
  // The engine scales the vertices and the offset with the sign: mirrored, the body stands on what was its top.
  const { y: sy } = entity.scale
  return { radius, height: (max.y - min.y) * scale.y, bottom: collider.offset[1] * sy + Math.min(min.y * sy, max.y * sy) }
}

/**
 * The body a 3D mover walks with: its solid Collider and its RigidBody's
 * step and slope. Null without both, or with a collider of no finite size.
 */
export function navigationAgentOf(entity: Entity): NavigationAgent3d | null {
  const collider = entity.get(Collider)
  const rigid = entity.get(RigidBody)
  if (!collider || collider.sensor || !rigid) return null
  const extent = bodyExtent(entity, collider)
  if (!extent) return null
  const { radius, height, bottom: feet } = extent
  const agent = { radius, height, feet, stepHeight: Math.max(0, rigid.stepHeight), maxSlope: rigid.maxSlope }
  return Object.values(agent).every(Number.isFinite) && radius > 0 && height > 0 ? agent : null
}

/**
 * Where an entity's feet are: its position, lowered to the bottom of its
 * solid Collider; its position itself without one. A Route's goal is a
 * height of feet, and a centred capsule's position is half its height above
 * them.
 */
export function feetOf(entity: Entity): Point3d {
  const { x, y, z } = entity.position
  const collider = entity.get(Collider)
  if (!collider || collider.sensor) return { x, y, z }
  const bottom = bodyExtent(entity, collider)?.bottom ?? 0
  return { x, y: Number.isFinite(bottom) ? y + bottom : y, z }
}

/** A surface's height and the tangent of its slope. */
interface Surface {
  y: number
  rise: number
}

interface Ground extends Surface {
  /** The surface the old sweep would have stepped over, never a floor node. */
  platform?: Surface
}

/** Where the grid looks for ground: from `top` (the higher end's feet plus a body) down `depth`. */
interface Probe {
  agent: NavigationAgent3d
  top: number
  depth: number
}

/**
 * A Navigation Grid over a 3D scene's ground plane, `x` and `z` as a 2D
 * grid's `x` and `y` (issue #208, ADR 0038). Its cells are sampled from the
 * fixed level the first time something asks about them, and only then.
 */
export interface NavigationGrid3d extends NavigationGrid {
  readonly agent: NavigationAgent3d
  /** @internal The floor-aware query, absent on the legacy single-floor grid. */
  readonly layers?: NavigationLayers3d
  /** @internal Omitted without maneuver limits; undefined when the mover's support could not be verified. */
  readonly maneuvers?: NavigationManeuvers3d
  /** The height of a walkable cell's ground; null for a cell that is not walkable or outside the grid. */
  groundOf(cell: GridCell): number | null
  /** Whether a mover whose feet are at `y` beside the cell may step onto it: walkable, and within a step (plus its slope's rise) of `y`. */
  supports(cell: GridCell, y: number): boolean
  canStep(from: GridCell, to: GridCell): boolean
}

/** The square of cells, on the lattice anchored at the world origin, covering both ends plus the margin. */
function windowSpec(from: Point3d, to: Point3d): TilemapGridSpec {
  const cell = NAVIGATION_CELL_3D
  const column = (x: number): number => Math.floor(x / cell)
  const firstColumn = column(Math.min(from.x, to.x) - NAVIGATION_MARGIN_3D)
  const firstRow = column(Math.min(from.z, to.z) - NAVIGATION_MARGIN_3D)
  const mapWidth = column(Math.max(from.x, to.x) + NAVIGATION_MARGIN_3D) - firstColumn + 1
  const mapHeight = column(Math.max(from.z, to.z) + NAVIGATION_MARGIN_3D) - firstRow + 1
  return { mapWidth, mapHeight, cellSize: cell, originX: firstColumn * cell, originY: firstRow * cell }
}

/** A thin square slab of side `side` whose bottom face lies at `bottom`, centred over `at` on xz. */
function slab(at: GridPoint, bottom: number, side: number): CastVolume3d {
  return { shape: 'box', center: { x: at.x, y: bottom + SLAB, z: at.y }, size: { x: side, y: 2 * SLAB, z: side } }
}

/** Sample fixed support, retaining a platform hit only for clearance and step checks (ADR 0038). */
function sampleCell(game: Game, probe: Probe & { at: GridPoint }): Ground | null {
  const { at, top, depth, agent } = probe
  const volume = slab(at, top, NAVIGATION_CELL_3D)
  const hit = game.query.cast(volume, DOWN, depth, CLEARANCE)
  if (!hit?.entity.has(MovingPlatform)) return clearSurface(game, probe, hit)
  if (hit.distance === 0) return null

  // A full-cell hit can see a platform that the narrower body sweep misses.
  const fixed = game.query.cast(volume, DOWN, depth, SUPPORT)
  if (!fixed || fixed.distance - hit.distance > agent.stepHeight + HEIGHT_SLACK) return null
  const ground = clearSurface(game, probe, fixed)
  // Walking over a low platform still needs enough headroom above its top.
  const platform = clearSurface(game, probe, hit)
  return ground && platform ? { ...ground, platform } : null
}

/** A surface is walkable if its slope is climbable and the body clears the space above a step. */
function clearSurface(game: Game, { at, agent, top }: Probe & { at: GridPoint }, floor: RayHit3d | null): Surface | null {
  // Nothing under it within reach is a pit; a sweep that starts inside the level is under something taller than the probe.
  if (!floor || floor.distance === 0 || floor.normal.y < Math.cos(agent.maxSlope * DEGREES)) return null
  const y = top - floor.distance
  const { x: nx, y: ny, z: nz } = floor.normal
  const tilt = Math.max(ny, Number.EPSILON)
  // On a slope, a footprint wider than the cell reaches farther uphill than the cell's own highest point, `y`.
  const uphill = (Math.max(0, agent.radius - NAVIGATION_CELL_3D / 2) * (Math.abs(nx) + Math.abs(nz))) / tilt
  const clearance = agent.height - agent.stepHeight - uphill - HEIGHT_SLACK
  if (clearance > 0 && game.query.cast(slab(at, y + agent.height, 2 * agent.radius), DOWN, clearance, CLEARANCE)) return null
  return { y, rise: Math.sqrt(Math.max(0, 1 - tilt * tilt)) / tilt }
}

/** Each cell's ground within `spec`, sampled the first time it is asked for and remembered for the grid's life (A* asks about each cell many times). */
function groundSampler(game: Game, spec: TilemapGridSpec, probe: Probe): (cell: GridCell) => Ground | null {
  const sampled = new Map<number, Ground | null>()
  return (cell) => {
    const key = cellIndex(spec.mapWidth, spec.mapHeight, cell.column, cell.row)
    if (key === null) return null
    let ground = sampled.get(key)
    if (ground === undefined) {
      const bounds = gridCellBounds(spec, cell.column, cell.row)
      ground = bounds ? sampleCell(game, { ...probe, at: { x: bounds.centerX, y: bounds.centerY } }) : null
      sampled.set(key, ground)
    }
    return ground
  }
}

/** Options shared by the 3D Navigation Grid and Route helpers. */
export interface NavigationOptions3d extends ManeuverLimits3d {
  /** Sample stacked floors instead of using the original single-floor planner (default false). */
  multiFloor?: boolean
}

/**
 * The 3D Navigation Grid (issue #208, ADR 0038) a mover with `agent`'s body
 * plans over from `from` to `to`, both where feet stand (see `feetOf`): the
 * square of cells around both plus NAVIGATION_MARGIN_3D, on the lattice
 * anchored at the world origin.
 * Built fresh for every plan, like the 2D grid; each cell is sampled at most
 * once, when A* or a line test first asks about it.
 */
export function buildNavigationGrid3d(game: Game, ends: { from: Point3d; to: Point3d; maneuver?: ManeuverContext3d } & NavigationOptions3d, agent: NavigationAgent3d): NavigationGrid3d {
  const { from, to, maneuver } = ends
  const spec = windowSpec(from, to)
  const top = Math.max(from.y, to.y) + agent.height
  const probe = { agent, top, depth: top - (Math.min(from.y, to.y) - agent.height) }
  const terrain = ends.multiFloor === true && validProbe(spec, probe) ? game.physics.world?.navigationTerrain() : undefined
  const geometry = { ...gridGeometry(spec), agent }
  if (!terrain) {
    const rules = { ...geometry, ...singleFloorRules(agent, groundSampler(game, spec, probe)) }
    return maneuver ? { ...rules, maneuvers: undefined } : rules
  }
  const layers = new NavigationLayers3d(spec, {
    agent,
    terrain,
    obstruction: (at, bottom, depth) => terrain.headroom({ x: at.x, y: bottom + SLAB, z: at.y }, 2 * agent.radius, depth),
  })
  const rules = { ...geometry, ...floorRules(layers) }
  return maneuver ? { ...rules, maneuvers: navigationManeuvers(terrain, agent, maneuver) } : rules
}

function validProbe(spec: TilemapGridSpec, { agent, top, depth }: Probe): boolean {
  const { radius, height, feet, maxSlope, stepHeight } = agent
  const values = [spec.originX, spec.originY, spec.mapWidth * spec.mapHeight, top, depth, 2 * radius, height, feet, maxSlope, stepHeight]
  return agent.radius > 0 && agent.height > 0 && agent.stepHeight >= 0 && values.every((value) => value !== undefined && Number.isFinite(Math.fround(value))) &&
    Number.isSafeInteger(spec.mapWidth * spec.mapHeight)
}

function gridGeometry(spec: TilemapGridSpec): Pick<NavigationGrid, 'spec' | 'columns' | 'rows' | 'cellAt' | 'cellCenter'> {
  return {
    spec,
    columns: spec.mapWidth,
    rows: spec.mapHeight,
    cellAt(point) {
      const cell = gridCellAt(spec, point.x, point.y)
      return cell ? { column: cell.column, row: cell.row } : null
    },
    cellCenter(cell) {
      const bounds = gridCellBounds(spec, cell.column, cell.row)
      return bounds ? { x: bounds.centerX, y: bounds.centerY } : null
    },
  }
}

type GroundRules = Omit<NavigationGrid3d, keyof ReturnType<typeof gridGeometry> | 'agent'>

function floorRules(layers: NavigationLayers3d): GroundRules {
  return {
    layers,
    levelsAt: (cell) => layers.levelsAt(cell),
    isWalkable: (cell) => layers.groundOf(cell) !== null,
    groundOf: (cell) => layers.groundOf(cell),
    supports: (cell, feet) => layers.resolve(cell, feet) !== null,
    canStep: (from, to) => layers.canStep(from, to),
    outOfWork: () => layers.exhausted,
  }
}

function singleFloorRules(agent: NavigationAgent3d, groundAt: (cell: GridCell) => Ground | null): GroundRules {
  const reach = (ground: Surface, distance: number): number => agent.stepHeight + distance * ground.rise + HEIGHT_SLACK
  const withinStep = (a: Surface, b: Surface, distance: number): boolean =>
    Math.abs(a.y - b.y) <= reach(a.rise > b.rise ? a : b, distance)
  return {
    isWalkable: (cell) => groundAt(cell) !== null,
    groundOf: (cell) => groundAt(cell)?.y ?? null,
    supports(cell, y) {
      const ground = groundAt(cell)
      return ground !== null && Math.abs(ground.y - y) <= reach(ground, NAVIGATION_CELL_3D)
    },
    canStep(fromCell, toCell) {
      const a = groundAt(fromCell)
      const b = groundAt(toCell)
      if (!a || !b) return false
      const distance = Math.hypot(toCell.column - fromCell.column, toCell.row - fromCell.row) * NAVIGATION_CELL_3D
      if (!withinStep(a, b, distance)) return false
      // A fixed step and a platform on it can form one higher obstacle.
      return !(a.platform || b.platform) || withinStep(a.platform ?? a, b.platform ?? b, distance)
    },
  }
}
