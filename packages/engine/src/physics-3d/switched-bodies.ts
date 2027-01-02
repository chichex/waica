import type { Collider } from '../components/collider.js'
import type { Entity } from '../entity.js'
import type { BodyRecord } from './body-sync.js'

/** What one world remembers of the Colliders turned off and on (issue #573), so that a game that turns none pays nothing. */
export class SwitchedBodies {
  /** Some Collider has been turned off: until then the dispatches have none to look for. */
  anyOff = false
  /** Colliders turned on whose new body no step has had; null until there is one. */
  private waking: Collider[] | null = null

  see(collider: Collider | undefined): void {
    if (collider && !collider.enabled) this.anyOff = true
  }

  built({ collider }: BodyRecord): void {
    if (collider._turnedOn) (this.waking ??= []).push(collider)
  }

  /** The bodies turned on have had their first step: one built again later takes its `velocity`, as any does. */
  stepped(records: ReadonlyMap<Entity, BodyRecord>): void {
    if (!this.waking) return
    for (const collider of this.waking) {
      if (records.get(collider.entity)?.collider === collider) collider._turnedOn = false
    }
    this.waking = null
  }
}
