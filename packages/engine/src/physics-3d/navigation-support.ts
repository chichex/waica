import type { Entity } from '../entity.js'
import { boneOf, parentOf } from '../entity-hierarchy.js'
import type { BodyRecord } from './body-sync.js'
import { platformMotionOf } from './platform-move.js'

type Records = ReadonlyMap<Entity, BodyRecord>

/** Level geometry that something carries: a bone, a body that is not fixed, a platform, or a parent that moved it. */
function carriedSupport(record: BodyRecord, records: Records, moved: WeakSet<BodyRecord>): boolean {
  if (moved.has(record)) return true
  for (let child = record.entity, parent = parentOf(child); parent; child = parent, parent = parentOf(child)) {
    const carrier = records.get(parent)
    if (boneOf(child) || (carrier && carrier.kind !== 'fixed') || platformMotionOf(parent)) return true
  }
  return false
}

/** @internal Whether a shape is fixed support for a planned drop or jump, including level geometry grouped under static nodes. */
export function fixedSupport(entry: { record: BodyRecord; index: number } | undefined, records: Records, moved: WeakSet<BodyRecord>): boolean {
  if (!entry) return false
  const { record, index } = entry
  return record.terrain && record.entity.alive && record.shapes[index]?.isEnabled() === true && record.body.isEnabled() && !carriedSupport(record, records, moved)
}

/** @internal The shape the last character move stood on, while the entity is still where that move left it. */
export function standingShape(record: BodyRecord | undefined, entity: Entity): number | undefined {
  if (!record?.grounded) return undefined
  const at = record.body.translation()
  return at.x === entity.position.x && at.y === entity.position.y && at.z === entity.position.z ? record.groundShape : undefined
}

/**
 * Moves each fixed child body to where its entity hangs now (ADR 0050).
 * Heightmaps, including roots, follow only translation. These bodies are
 * put there, not swept: they carry and push nothing.
 */
export class FollowingBodies {
  private readonly carried = new WeakMap<BodyRecord, number[]>()
  /** The bodies that were moved after they were first placed: no fixed support for a planned drop or jump. */
  readonly moved = new WeakSet<BodyRecord>()

  /** Whether any body was put somewhere else, so queries must be refreshed. */
  follow(records: Iterable<BodyRecord>): boolean {
    let any = false
    for (const record of records) {
      if (record.kind !== 'fixed' || (!record.translationOnly && !parentOf(record.entity))) continue
      const { position: t, node } = record.entity
      const q = node.quaternion
      const pose = record.translationOnly ? [t.x, t.y, t.z] : [t.x, t.y, t.z, q.x, q.y, q.z, q.w]
      const last = this.carried.get(record)
      if (last?.every((value, index) => value === pose[index])) continue
      if (last) this.moved.add(record)
      this.carried.set(record, pose)
      record.body.setTranslation({ x: t.x, y: t.y, z: t.z }, true)
      if (!record.translationOnly) record.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true)
      any = true
    }
    return any
  }
}
