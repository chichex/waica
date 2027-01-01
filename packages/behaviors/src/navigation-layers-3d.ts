import { cellBounds, cellIndex, type Game, type Point3d, type TilemapGridSpec } from '@waica/engine'
import type { NavigationAgent3d } from './navigation-grid-3d.js'
import type { GridCell, GridPoint } from './navigation-grid.js'
import type { Foothold } from './route-3d.js'

const FLOOR_LIMIT = 4
const SLACK = 0.002
const SAMPLE = 0.1
const CONTACT_SIDE = 0.02
const DEGREES = Math.PI / 180

type Terrain = ReturnType<NonNullable<Game['physics']['world']>['navigationTerrain']>
type Contact = ReturnType<Terrain['supports']>[number]
type Obstruction = (at: GridPoint, bottom: number, depth: number) => Point3d | null | undefined

/** A floor and its directional rise, from the contact normal. */
interface Floor {
  y: number
  dx: number
  dz: number
  flatShape?: number
}

interface PointOnFloor {
  at: GridPoint
  floor: Floor
}

interface FloorProbe {
  terrain: Terrain
  agent: NavigationAgent3d
  obstruction: Obstruction
  samples: Map<string, Floor[]>
}

/** Per-plan cache of floor nodes and the transitions A* and its corner rule share. */
export class NavigationLayers3d {
  private readonly columns = new Map<number, Floor[]>()
  private readonly edges = new Map<string, boolean>()

  private readonly probe: FloorProbe

  constructor(private readonly spec: TilemapGridSpec, probe: Omit<FloorProbe, 'samples'>) {
    this.probe = { ...probe, samples: new Map() }
  }

  get exhausted(): boolean { return this.probe.terrain.exhausted }

  levelsAt(cell: GridCell): GridCell[] {
    const { column, row } = cell
    return this.floorsAt(cell).map((_, layer) => layer === 0 ? { column, row } : { column, row, layer })
  }

  groundOf(cell: GridCell): number | null {
    return this.floorOf(cell)?.y ?? null
  }

  resolve(cell: GridCell, feet: number): GridCell | null {
    const floors = this.floorsAt(cell)
    const floor = closest(floors, feet)
    if (!floor) return null
    const rise = (Math.abs(floor.dx) + Math.abs(floor.dz)) * this.spec.cellSize / 2
    if (Math.abs(floor.y - feet) > footTolerance(this.probe.agent) + rise) return null
    const layer = floors.indexOf(floor)
    const { column, row } = cell
    return layer === 0 ? { column, row } : { column, row, layer }
  }

  /** The precise goal must be on the selected floor and walkable from its node. */
  goalIn(cell: GridCell, at: Foothold): GridCell | null {
    const node = this.resolve(cell, at.feet)
    const start = node && this.nodePoint(node)
    const end = closest(floorsAtPoint(this.probe, at), at.feet)
    if (!start || !matchesFeet(end, at.feet, this.probe.agent)) return null
    return followsFloor(this.probe, start, { at, floor: end }) ? node : null
  }

  canStep(from: GridCell, to: GridCell): boolean {
    const key = `${from.column},${from.row},${from.layer ?? 0}:${to.column},${to.row},${to.layer ?? 0}`
    const cached = this.edges.get(key)
    if (cached !== undefined) return cached
    const a = this.nodePoint(from)
    const b = this.nodePoint(to)
    const ok = !!a && !!b && followsFloor(this.probe, a, b)
    this.edges.set(key, ok)
    return ok
  }

  segment(from: Foothold, to: Foothold): boolean {
    const { probe } = this
    const a = closest(floorsAtPoint(probe, from), from.feet)
    const b = closest(floorsAtPoint(probe, to), to.feet)
    if (!matchesFeet(a, from.feet, probe.agent) || !matchesFeet(b, to.feet, probe.agent)) return false
    return followsFloor(probe, { at: from, floor: a }, { at: to, floor: b })
  }

  private nodePoint(cell: GridCell): PointOnFloor | null {
    const floor = this.floorOf(cell)
    const at = centerOf(this.spec, cell)
    return floor && at ? { at, floor } : null
  }

  private floorOf(cell: GridCell): Floor | undefined {
    return this.floorsAt(cell)[cell.layer ?? 0]
  }

  private floorsAt(cell: GridCell): Floor[] {
    const key = cellIndex(this.spec.mapWidth, this.spec.mapHeight, cell.column, cell.row)
    if (key === null) return []
    let floors = this.columns.get(key)
    if (!floors) {
      const at = centerOf(this.spec, cell)
      floors = at ? floorsAtPoint(this.probe, at) : []
      this.columns.set(key, floors)
    }
    return floors
  }
}

function centerOf(spec: TilemapGridSpec, cell: GridCell): GridPoint | null {
  const bounds = cellBounds(spec, cell.column, cell.row)
  return bounds ? { x: bounds.centerX, y: bounds.centerY } : null
}

function closest(floors: readonly Floor[], feet: number): Floor | undefined {
  let best: Floor | undefined
  for (const floor of floors) if (!best || Math.abs(floor.y - feet) < Math.abs(best.y - feet)) best = floor
  return best
}

function footTolerance(agent: NavigationAgent3d): number {
  return Math.min(agent.height / 2, Math.max(0.05, agent.stepHeight)) + SLACK
}

function matchesFeet(floor: Floor | undefined, feet: number, agent: NavigationAgent3d): floor is Floor {
  return floor !== undefined && Math.abs(floor.y - feet) <= footTolerance(agent)
}

function walkableSlope({ normal, y, flatShape }: Contact, minY: number): Floor[] {
  if (normal.y <= 0 || normal.y < minY) return []
  return [{ y, dx: -normal.x / normal.y, dz: -normal.z / normal.y, flatShape }]
}

function rawFloors({ terrain, agent }: FloorProbe, at: GridPoint): Floor[] {
  const minY = Math.cos(agent.maxSlope * DEGREES)
  return terrain.supports({ x: at.x, z: at.y, side: CONTACT_SIDE }).flatMap((hit) => walkableSlope(hit, minY))
}

function hasHeadroom(probe: FloorProbe, { at, floor }: PointOnFloor): boolean {
  const { agent, obstruction } = probe
  const uphill = agent.radius * (Math.abs(floor.dx) + Math.abs(floor.dz))
  const depth = agent.height - agent.stepHeight - uphill - SLACK
  if (depth <= 0) return true
  const hit = obstruction(at, floor.y + agent.height, depth)
  if (hit === null) return true
  if (!hit || hit.y >= floor.y + agent.height - SLACK) return false
  return stairsUnderFootprint(probe, { at, floor }, hit)
}

/** Two short risers may be under the same footprint. Allow the higher
 * obstruction only if its top is itself approached on connected ground. */
function stairsUnderFootprint(probe: FloorProbe, from: PointOnFloor, hit: Point3d): boolean {
  const dx = hit.x - from.at.x
  const dz = hit.z - from.at.y
  const samples = Math.max(1, Math.ceil(Math.hypot(dx, dz) / SAMPLE))
  if (samples > Math.ceil(2 * probe.agent.radius / SAMPLE) + 1) return false
  const advance = { x: dx / samples, y: dz / samples }
  let previous = from.floor
  for (let i = 1; i <= samples; i += 1) {
    const at = { x: from.at.x + advance.x * i, y: from.at.y + advance.y * i }
    const step = rawFloors(probe, at).filter((floor) => withinStep({ agent: probe.agent, advance }, previous, floor))
    const floor = step.sort((a, b) => b.y - a.y)[0]
    if (!floor) return false
    previous = floor
  }
  return previous.y >= hit.y - SLACK
}

function floorsAtPoint(probe: FloorProbe, at: GridPoint): Floor[] {
  if (probe.terrain.exhausted) return []
  // Both directions of an edge ask for the same points, up to rounding.
  const key = `${at.x.toFixed(5)},${at.y.toFixed(5)}`
  const cached = probe.samples.get(key)
  if (cached) return cached
  const floors = sampleFloors(probe, at)
  probe.samples.set(key, floors)
  return floors
}

function sampleFloors(probe: FloorProbe, at: GridPoint): Floor[] {
  const candidates = rawFloors(probe, at).sort((a, b) => a.y - b.y)
  const floors: Floor[] = []
  let previous = -Infinity
  for (const floor of candidates) {
    if (!hasHeadroom(probe, { at, floor })) continue
    // Consecutive contacts within one step are one support, even when a
    // staircase or tessellated ramp supplies several faces at the same point.
    const same = floor.y - previous <= probe.agent.stepHeight + SLACK
    if (!same && floors.length === FLOOR_LIMIT) break
    if (same) floors.pop()
    floors.push(floor)
    previous = floor.y
  }
  return floors
}

/** Check successive short sections, so two risers between cell centres are not one tall step. */
function followsFloor(probe: FloorProbe, a: PointOnFloor, b: PointOnFloor): boolean {
  const dx = b.at.x - a.at.x
  const dz = b.at.y - a.at.y
  const distance = Math.hypot(dx, dz)
  if (!Number.isFinite(distance)) return false
  if (distance < SLACK) return Math.abs(a.floor.y - b.floor.y) < SLACK
  if (clearAcrossFace(probe, a, b)) return true
  const samples = Math.ceil(distance / SAMPLE)
  const advance = { x: dx / samples, y: dz / samples }
  let previous = a.floor
  for (let i = 1; i < samples; i += 1) {
    const at = { x: a.at.x + i * advance.x, y: a.at.y + i * advance.y }
    const floor = closest(floorsAtPoint(probe, at), previous.y)
    if (!floor || !withinStep({ agent: probe.agent, advance }, previous, floor)) return false
    previous = floor
  }
  return withinStep({ agent: probe.agent, advance }, previous, b.floor)
}

function clearAcrossFace({ agent, terrain }: FloorProbe, a: PointOnFloor, b: PointOnFloor): boolean {
  if (a.floor.flatShape === undefined || a.floor.flatShape !== b.floor.flatShape || Math.abs(a.floor.y - b.floor.y) > SLACK) return false
  const height = agent.height - agent.stepHeight - SLACK
  const y = a.floor.y + agent.stepHeight + SLACK + height / 2
  return terrain.clearsSpan({ from: { x: a.at.x, y, z: a.at.y }, to: { x: b.at.x, y, z: b.at.y } },
    { x: agent.radius * 2, y: height, z: agent.radius * 2 })
}

function withinStep({ agent, advance }: { agent: NavigationAgent3d; advance: GridPoint }, a: Floor, b: Floor): boolean {
  const rise = Math.max(Math.abs(a.dx * advance.x + a.dz * advance.y), Math.abs(b.dx * advance.x + b.dz * advance.y))
  return Math.abs(a.y - b.y) <= agent.stepHeight + rise + SLACK
}
