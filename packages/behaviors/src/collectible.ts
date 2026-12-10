import { Component, type Entity } from '@waica/engine'
import { Health } from './health.js'

/**
 * Collected when its Hitbox mask dispatches an overlap: adds its value to a
 * stat, heals the collector by `heal` when it has a Health, fires onCollect
 * and destroys itself. Shipped collectibles target the `player` layer; this
 * handler deliberately does not recheck identity.
 *
 * The stat is what the player carries (ADR 0034): coins and potions count
 * points, a key adds to the `keys` stat a Door spends.
 */
export class Collectible extends Component {
  static override componentName = 'Collectible'
  static override params = {
    value: { label: 'Value', min: 1, max: 100, step: 1 },
    stat: { label: 'Adds to stat', ref: 'stat' as const },
    heal: { label: 'Heals', min: 0, max: 20, step: 1 },
  }

  value = 1
  /** Stat receiving the value ('' collects without counting anywhere). */
  stat = 'points'
  /** Health the collector gets back (issue #201); 0 heals nothing, and a collector without Health ignores it. */
  heal = 0
  onCollect?: (value: number) => void

  override onCollide(other: Entity): void {
    this.onCollect?.(this.value)
    if (this.stat) this.game.stats.add(this.stat, this.value)
    if (this.heal > 0) other.get(Health)?.heal(this.heal)
    this.game.events.emit('collect', this.value)
    this.entity.destroy()
  }
}
