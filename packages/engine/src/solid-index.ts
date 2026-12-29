import { collisionBody, mirroredLayout, type BodyLayout } from './collision-body.js'
import { collisionBounds, unionBounds, type CollisionBody, type CollisionBounds } from './collision-shape.js'
import type { Component } from './component.js'
import { Solid } from './components/solid.js'
import { Tilemap } from './components/tilemap.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { watchProperties } from './property-watch.js'
import { isSolidSource, type SolidSource } from './scene-solids.js'
import { cellRange, eachCell, type CellRange } from './spatial-broadphase.js'

/** What moves a Solid on the plane: the solver reads no z. */
const POSITION_AXES = ['x', 'y']
/** What moves or resizes a Solid on its entity, besides the entity's mirror (`coveredBounds`). */
const SOLID_FIELDS = ['entity', 'shape', 'width', 'height', 'offsetX', 'offsetY']

/** A Solid the index holds, and where it comes from. */
interface HeldSolid {
  readonly solid: Solid
  /** The entity whose component it is or comes from. */
  readonly holder: Entity
  /** The Solid itself, or the Tilemap whose cell it is. */
  readonly component: Component
  /** Its place among its component's Solids. */
  readonly place: number
}

/** A component of a game's own that derives Solids: nothing tells when its list changes, so it is asked on every read. */
interface ForeignSource {
  readonly holder: Entity
  readonly source: Component & SolidSource
}

/** What the index holds of one entity, to take it out again. */
interface EntityRecord {
  readonly filed: { readonly held: HeldSolid; readonly range: CellRange }[]
  readonly loose: HeldSolid[]
  readonly foreign: readonly ForeignSource[]
}

/**
 * Where a Solid comes in `sceneSolids`' order: its entity's node id, which
 * three counts up as entities spawn, its component's place there, -1 for the
 * entity's direct Solid, and its place among that component's Solids.
 */
type SceneOrder = readonly [entity: number, component: number, place: number]

interface FoundSolid {
  readonly solid: Solid
  readonly order: SceneOrder
}

export interface SolidIndexStats {
  /** How many Solids the last read compared with its bounds, one by one. */
  readonly examined: number
}

const inSceneOrder = ({ order: a }: FoundSolid, { order: b }: FoundSolid): number =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** Whether a component is a Tilemap that tells of its Solids' changes: not one of a subclass with a `solids()` of its own. */
function tellsOfItsSolids(component: Component): component is Tilemap {
  return component instanceof Tilemap && component.solids === Tilemap.prototype.solids
}

/** Every Solid of an entity but its foreign sources'. Each direct one, though only the first counts: a game may take that one out. */
function heldSolids(holder: Entity): HeldSolid[] {
  return holder.components.flatMap((component): HeldSolid[] => {
    if (component instanceof Solid) return [{ solid: component, holder, component, place: 0 }]
    if (!tellsOfItsSolids(component)) return []
    return component.solids().map((solid, place) => ({ solid, holder, component, place }))
  })
}

function foreignSources(holder: Entity): ForeignSource[] {
  return holder.components.flatMap((source) =>
    isSolidSource(source) && !tellsOfItsSolids(source) ? [{ holder, source }] : [],
  )
}

/** Where a held Solid's component stands on its entity now, as in `SceneOrder`; null once a game took it out of `components`. */
function componentPlace({ solid, holder, component }: HeldSolid): number | null {
  if (component === solid) return holder.get(Solid) === solid ? -1 : null
  const place = holder.components.indexOf(component)
  return place === -1 ? null : place
}

/** A body's bounds. A rectangle's, which hold a circle too, need no outline. */
function boundsOf(body: CollisionBody): CollisionBounds {
  if (body.shape === 'polygon') return collisionBounds(body)
  const halfWidth = Math.abs(body.width) / 2
  const halfHeight = Math.abs(body.height) / 2
  return { left: body.x - halfWidth, right: body.x + halfWidth, top: body.y + halfHeight, bottom: body.y - halfHeight }
}

/**
 * The bounds over both ways a Solid that is no polygon can stand on its
 * entity, unmirrored and mirrored, so turning its entity never takes it out
 * of its cells: what mirrors an entity may be a Clip Target of a game's own,
 * which tells nobody. A Tilemap's cells never mirror (ADR 0062).
 */
function coveredBounds({ solid, holder, component }: HeldSolid): CollisionBounds {
  const { x, y } = holder.position
  const boundsAs = ({ offsetX, offsetY, width, height }: BodyLayout): CollisionBounds =>
    boundsOf({ x: x + offsetX, y: y + offsetY, width, height })
  const unmirrored = boundsAs(solid)
  if (component !== solid) return unmirrored
  return unionBounds(unmirrored, boundsAs(mirroredLayout(solid, holder.game.projection)))
}

/** Whether a Solid, as it stands now, surely overlaps nothing inside `bounds`. One with no finite bounds never is. */
function isFar(solid: Solid, bounds: CollisionBounds): boolean {
  const own = boundsOf(collisionBody(solid))
  if (![own.left, own.right, own.top, own.bottom].every(Number.isFinite)) return false
  return (
    own.right <= bounds.left || own.left >= bounds.right || own.top <= bounds.bottom || own.bottom >= bounds.top
  )
}

/** The median of the Solids' larger sides, the size of a cell; null when none has a size to go by. */
function typicalSide(held: readonly HeldSolid[]): number | null {
  const sides = held
    .filter(({ solid }) => solid.shape !== 'polygon')
    .map(({ solid }) => Math.max(Math.abs(solid.width), Math.abs(solid.height)))
    .filter((side) => Number.isFinite(side) && side > 0)
    .sort((a, b) => a - b)
  return sides[Math.floor(sides.length / 2)] ?? null
}

/**
 * The live scene's Solids by where they stand, for the 2D movers (ADR 0065).
 * It lasts from the first read to the scene's end and is told of changes
 * instead of looking for them: whatever can move, resize, add or remove a
 * Solid marks its entity (`changed`), and the next read files that entity
 * again, so no read walks the scene and none is ever out of date.
 *
 * A Solid is filed in the cells it covers once the writes that move or resize
 * it are watched. The ones it cannot file or watch stay loose: polygons (a
 * game may edit their `points` in place), the ones too large for the grid or
 * with no finite size, the ones that stand on another entity and the ones
 * with a computed field. A read compares those one by one with its bounds, as
 * it does the Solids of a game's own SolidSource. Package-internal: read it
 * through `nearSolids`.
 */
export class SolidIndex {
  /** False until the first read: a scene where nothing moves among Solids pays nothing. */
  private built = false
  /** Settled by the first Solids that have a size, for as long as the scene lasts. */
  private cellSize: number | null = null
  private examined = 0
  private readonly pending = new Set<Entity>()
  private readonly records = new Map<Entity, EntityRecord>()
  private readonly cells = new Map<string, Set<HeldSolid>>()
  private readonly loose = new Set<HeldSolid>()
  private readonly foreign = new Set<ForeignSource>()

  constructor(private readonly game: Game) {}

  get stats(): SolidIndexStats {
    return { examined: this.examined }
  }

  /** An entity's Solids may have moved, changed or appeared: the next read files them again. */
  changed(entity: Entity): void {
    // With no component it holds no Solid: a fresh spawn, or a destroyed entity a game still writes to.
    if (this.built && entity.components.length > 0) this.pending.add(entity)
  }

  /** Takes a destroyed entity out at once. */
  remove(entity: Entity): void {
    this.pending.delete(entity)
    this.unfile(entity)
  }

  /** Forgets the scene. The next read files whatever entities the Game holds by then, the ones that outlived the scene included. */
  clear(): void {
    this.built = false
    this.cellSize = null
    this.pending.clear()
    this.records.clear()
    this.cells.clear()
    this.loose.clear()
    this.foreign.clear()
  }

  /**
   * The Solids but the mover's own that may overlap something inside
   * `bounds`, in `sceneSolids`' order; null when the bounds are not finite or
   * cover too many cells to be worth reading here.
   */
  near(mover: Entity, bounds: CollisionBounds): Solid[] | null {
    this.settle()
    const filed = this.filedIn(bounds)
    if (!filed) return null
    this.examined = 0
    const found: FoundSolid[] = []
    const examine = (solid: Solid, order: SceneOrder): void => {
      this.examined += 1
      if (!isFar(solid, bounds)) found.push({ solid, order })
    }
    for (const held of [...this.loose, ...filed]) {
      const component = held.holder === mover ? null : componentPlace(held)
      if (component !== null) examine(held.solid, [held.holder.node.id, component, held.place])
    }
    for (const { holder, source } of this.foreign) {
      const component = holder === mover ? -1 : holder.components.indexOf(source)
      if (component === -1) continue
      let place = 0
      for (const solid of source.solids()) examine(solid, [holder.node.id, component, place++])
    }
    return found.sort(inSceneOrder).map(({ solid }) => solid)
  }

  /** The Solids filed in the cells `bounds` cover; null when they cover too many, or are not finite. */
  private filedIn(bounds: CollisionBounds): ReadonlySet<HeldSolid> | null {
    const filed = new Set<HeldSolid>()
    if (this.cellSize === null) return filed
    const range = cellRange(bounds, this.cellSize)
    if (!range) return null
    eachCell(range, (key) => {
      for (const held of this.cells.get(key) ?? []) filed.add(held)
    })
    return filed
  }

  /** Files again the entities that changed since the last read; on the first one, the whole scene. */
  private settle(): void {
    if (!this.built) {
      this.built = true
      for (const entity of this.game.entities) this.changed(entity)
    }
    if (this.pending.size === 0) return
    this.cellSize ??= typicalSide([...this.pending].flatMap((entity) => heldSolids(entity)))
    for (const entity of this.pending) {
      this.file(entity)
      this.pending.delete(entity)
    }
  }

  private file(entity: Entity): void {
    this.unfile(entity)
    // A destroyed entity counts while its onDestroy hooks run, and never again once it is off the scene's list.
    if (!entity.alive && !this.game.entities.includes(entity)) return
    const record: EntityRecord = { filed: [], loose: [], foreign: foreignSources(entity) }
    for (const held of heldSolids(entity)) {
      const range = this.cellsOf(held)
      if (range) {
        record.filed.push({ held, range })
        eachCell(range, (key) => this.cellAt(key).add(held))
      } else {
        record.loose.push(held)
        this.loose.add(held)
      }
    }
    for (const source of record.foreign) this.foreign.add(source)
    if (record.filed.length + record.loose.length + record.foreign.length > 0) this.records.set(entity, record)
  }

  private unfile(entity: Entity): void {
    const record = this.records.get(entity)
    if (!record) return
    this.records.delete(entity)
    for (const { held, range } of record.filed) {
      eachCell(range, (key) => {
        const cell = this.cellAt(key)
        cell.delete(held)
        if (cell.size === 0) this.cells.delete(key)
      })
    }
    for (const held of record.loose) this.loose.delete(held)
    for (const source of record.foreign) this.foreign.delete(source)
  }

  /** The cells a Solid is filed in, its writes watched from now on; null when it has to stay loose. */
  private cellsOf(held: HeldSolid): CellRange | null {
    const { solid, holder } = held
    if (solid.shape === 'polygon' || solid.entity !== holder || !this.watch(held)) return null
    return this.cellSize === null ? null : cellRange(coveredBounds(held), this.cellSize)
  }

  /** Hears of every write that moves or resizes a Solid; false when one could go unheard. */
  private watch({ solid, holder }: HeldSolid): boolean {
    const { position } = holder
    const moved = (): void => {
      // An entity leaves this object when its scene's projection changes, and then only drawing writes it.
      if (holder.position === position) this.changed(holder)
    }
    return (
      watchProperties(position, POSITION_AXES, moved) &&
      watchProperties(solid, SOLID_FIELDS, () => this.changed(holder))
    )
  }

  private cellAt(key: string): Set<HeldSolid> {
    const known = this.cells.get(key)
    if (known) return known
    const cell = new Set<HeldSolid>()
    this.cells.set(key, cell)
    return cell
  }
}
