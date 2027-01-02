import type { BodyContact, Component } from '../component.js'
import type { Entity } from '../entity.js'
import type { Game } from '../game.js'
import type { BodyRecord } from './body-sync.js'
import type { PhysicsWorld } from './physics-world.js'
import type { RapierManifold } from './rapier-module.js'

/** Adds zero so a negated zero reads as 0, not -0. */
const clean = (value: number): number => value + 0

/** The contact one Rapier manifold makes for `record` against `other`, or null when it holds no solver contact point. */
function manifoldContact(sides: readonly [BodyRecord, BodyRecord], manifold: RapierManifold, flipped: boolean): BodyContact | null {
  const [record, other] = sides
  const point = manifold.numSolverContacts() > 0 ? manifold.solverContactPoint(0) : null
  if (!point) return null
  // The manifold's normal points from its first shape to its second; `flipped` says that first shape is the other one, so it is negated to point from ours.
  const n = manifold.normal()
  const sign = flipped ? -1 : 1
  return {
    entity: record.entity,
    other: other.entity,
    normal: { x: clean(sign * n.x), y: clean(sign * n.y), z: clean(sign * n.z) },
    point: { x: point.x, y: point.y, z: point.z },
  }
}

/** The solid contacts of one body this step, one per other entity however many shapes of the two touch, read from Rapier's narrow phase. */
function contactsOf(world: PhysicsWorld, records: readonly BodyRecord[]): BodyContact[] {
  const contacts = new Map<Entity, BodyContact>()
  for (const record of records) addContacts(world, record, contacts)
  return [...contacts.values()]
}

function addContacts(world: PhysicsWorld, record: BodyRecord, contacts: Map<Entity, BodyContact>): void {
  if (record.sensor) return
  for (const own of record.shapes) {
    world.raw.contactPairsWith(own, (shape) => {
      const other = world.recordOfCollider(shape.handle)
      if (!other || other.entity === record.entity || contacts.has(other.entity)) return
      world.raw.contactPair(own, shape, (manifold, flipped) => {
        if (contacts.has(other.entity)) return
        const contact = manifoldContact([record, other], manifold, flipped)
        if (contact) contacts.set(other.entity, contact)
      })
    })
  }
}

const listens = (component: Component): boolean => typeof component.onBodyContact === 'function'

function deliver(world: PhysicsWorld, contacts: readonly BodyContact[], receivers: readonly Component[]): void {
  for (const contact of contacts) {
    if (!contact.entity.alive || !contact.other.alive) continue
    // A handler of this step may have turned one of the two off.
    if (world.turnedOff(contact.entity) || world.turnedOff(contact.other)) continue
    for (const component of receivers) component.onBodyContact?.(contact)
  }
}

/**
 * After the physics step (CA-15): every component on an entity with a solid
 * Collider that implements `onBodyContact` hears about each other entity it
 * touches, once per step, with the normal pointing from it to the other. The
 * common scene, where no component listens, allocates nothing here: the
 * narrow phase is read only for an entity that has a receiver.
 */
export function dispatchBodyContacts(game: Game, world: PhysicsWorld): void {
  for (const entity of game.entities) {
    if (game.physics.world !== world) return
    if (!entity.alive || !entity.components.some(listens)) continue
    const records = world.partsOf(entity)
    if (records.length) deliver(world, contactsOf(world, records), entity.components.filter(listens))
  }
}
