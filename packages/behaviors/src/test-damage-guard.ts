// Test support, excluded from builds: a component that changes the damage its
// entity takes, as a project's armor or shield would (issue #413).
import { Component, type Entity } from '@waica/engine'

/** Leaves `change(amount)` of each hit on its entity, nothing by default, and keeps what it was asked. */
export class DamageGuard extends Component {
  static override componentName = 'DamageGuard'

  change: (amount: number) => number = () => 0
  readonly asked: Array<{ amount: number; source: Entity | undefined }> = []

  override modifyDamage(amount: number, source?: Entity): number {
    this.asked.push({ amount, source })
    return this.change(amount)
  }
}
