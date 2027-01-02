import { collisionMaskTargets } from '../collision-category.js'
import type { BodyRecord } from './body-sync.js'
import type { RapierCollider, RapierEventQueue, RapierHooks, RapierModule, RapierWorld } from './rapier-module.js'

/** Whether a solid body names any layer to go through: no pair goes through each other without one of the two doing so. */
export const namesLayers = (record: BodyRecord): boolean =>
  !record.sensor && Array.isArray(record.collider.passesThrough) && record.collider.passesThrough.length > 0

/**
 * The one rule of a pair (ADR 0097): two solid bodies of different entities go
 * through each other when the `passesThrough` of either names the `layer` of
 * the other. Both fields are read live.
 */
export function passesThrough(a: BodyRecord, b: BodyRecord): boolean {
  if (a.entity === b.entity || a.sensor || b.sensor) return false
  return collisionMaskTargets(a.collider.passesThrough, b.collider.layer) || collisionMaskTargets(b.collider.passesThrough, a.collider.layer)
}

/** What was last read of one body's fields, to tell when a game changes them. */
interface Reading {
  readonly names: boolean
  readonly list: string
  readonly layer: string
}

/**
 * Keeps the rule at work in one Rapier world. While no body names a layer, no
 * query asks for a predicate and no step for a hook, so the world behaves as
 * if the field did not exist.
 */
export class PassingBodies {
  private used = false
  private readonly readings = new WeakMap<BodyRecord, Reading>()
  private events: RapierEventQueue | null = null
  /** Rapier calls it while it steps, when it may not be called back: it only reads the engine's own records. */
  private readonly hooks: RapierHooks

  constructor(
    private readonly R: RapierModule,
    /** The record that owns a Rapier collider handle. */
    readonly recordOf: (handle: number) => BodyRecord | undefined,
    /** Every body of the world, walked again on each call. */
    private readonly bodies: () => Iterable<BodyRecord>,
  ) {
    this.hooks = {
      filterContactPair: (first, second) => {
        const a = recordOf(first)
        const b = recordOf(second)
        return a && b && passesThrough(a, b) ? null : R.SolverFlags.COMPUTE_IMPULSE
      },
      filterIntersectionPair: () => true,
    }
  }

  /** Whether some body named a layer at the last review. */
  get inUse(): boolean {
    return this.used
  }

  /** The rule for two bodies there may not be, for a mover's avoidance in `@waica/behaviors`. */
  between(a: BodyRecord | undefined, b: BodyRecord | undefined): boolean {
    return a !== undefined && b !== undefined && passesThrough(a, b)
  }

  /** The predicate for the queries of the body of `shape`: every solid stops it but those it goes through. */
  stops(shape: RapierCollider): ((solid: RapierCollider) => boolean) | undefined {
    const mover = this.used ? this.recordOf(shape.handle) : undefined
    if (!mover) return undefined
    return (solid) => {
      const other = this.recordOf(solid.handle)
      return !other || !passesThrough(mover, other)
    }
  }

  /** Steps the world as the last review left it: every step computes contacts, those of zero seconds too. */
  step(world: RapierWorld): void {
    if (this.used) world.step((this.events ??= new this.R.EventQueue(true)), this.hooks)
    else world.step()
  }

  /**
   * Reads the fields of every body, before they move. A change wakes the
   * dynamic ones: a sleeping body keeps the contacts it had, or the none.
   */
  review(): void {
    let used = false
    let changed = false
    for (const record of this.bodies()) {
      used ||= namesLayers(record)
      if (this.read(record)) changed = true
    }
    if (changed && (used || this.used)) {
      for (const { kind, body } of this.bodies()) if (kind === 'dynamic') body.wakeUp()
    }
    this.used = used
  }

  free(): void {
    this.events?.free()
    this.events = null
  }

  /**
   * Reads one body's fields and puts its contacts under the hook, or takes
   * them out; true when they are not what they were. A body seen for the first
   * time has no contacts yet, so it changes nothing.
   */
  private read(record: BodyRecord): boolean {
    const names = namesLayers(record)
    const list = names ? record.collider.passesThrough.join() : ''
    const { layer } = record.collider
    const before = this.readings.get(record)
    if (before && before.names === names && before.list === list && before.layer === layer) return false
    this.readings.set(record, { names, list, layer })
    if (names || before?.names) this.filterContacts(record, names)
    return before !== undefined
  }

  private filterContacts({ shapes }: BodyRecord, filtered: boolean): void {
    const { FILTER_CONTACT_PAIRS, NONE } = this.R.ActiveHooks
    for (const shape of shapes) shape.setActiveHooks(filtered ? FILTER_CONTACT_PAIRS : NONE)
  }
}
