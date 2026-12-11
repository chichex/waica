import { Component, type Entity } from '@waica/engine'
import { recordCollected, wasCollected } from './collected-record.js'
import { Health } from './health.js'

/**
 * Collected when its Hitbox mask dispatches an overlap: adds its value to a
 * stat, heals the collector by `heal` when it has a Health, fires onCollect
 * and destroys itself. Shipped collectibles target the `player` layer; this
 * handler deliberately does not recheck identity.
 *
 * The stat is what the player carries (ADR 0034): coins and potions count
 * points, a key adds to the `keys` stat a Door spends.
 *
 * With `remember` it stays collected (issue #300, ADR 0037): its name is
 * recorded in `game.saves.data.collected`, so neither a loaded Save nor
 * entering its scene again brings it back. Only a pickup its scene loaded
 * with is recorded: a spawned one never comes back anyway. With `autosave`,
 * collecting it also saves the game to the autosave slot.
 */
export class Collectible extends Component {
  static override componentName = 'Collectible'
  static override params = {
    value: { label: 'Value', min: 1, max: 100, step: 1 },
    stat: { label: 'Adds to stat', ref: 'stat' as const },
    heal: { label: 'Heals', min: 0, max: 20, step: 1 },
    remember: { label: 'Stays collected' },
    autosave: { label: 'Save on collect' },
  }

  value = 1
  /** Stat receiving the value ('' collects without counting anywhere). */
  stat = 'points'
  /** Health the collector gets back (issue #201); 0 heals nothing, and a collector without Health ignores it. */
  heal = 0
  /** Stays collected: recorded in the session's progress, so it is saved and never comes back. */
  remember = false
  /** Saves the game to the autosave slot once collected; it stays collected too, or a load would count it twice. */
  autosave = false
  onCollect?: (value: number) => void
  private _stopWaiting: (() => void) | null = null
  /** Whether its scene loaded with it: only such a pickup is recorded, since one spawned later (loot) may share an authored one's name. */
  private _loadedWithScene = false

  override onReady(): void {
    if (!this.remembered()) return
    // Once its whole scene loaded, by name: collected before, this session or in the Save just loaded, it goes.
    this._stopWaiting = this.game.events.on('sceneLoaded', () => {
      this._stopWaiting?.()
      this._loadedWithScene = true
      if (wasCollected(this.game, this.entity.name)) this.entity.destroy()
    })
  }

  override onDestroy(): void {
    this._stopWaiting?.()
  }

  override onCollide(other: Entity): void {
    this.onCollect?.(this.value)
    if (this.stat) this.game.stats.add(this.stat, this.value)
    if (this.heal > 0) other.get(Health)?.heal(this.heal)
    this.game.events.emit('collect', this.value)
    if (this.remembered() && this._loadedWithScene) recordCollected(this.game, this.entity.name)
    this.entity.destroy()
    if (this.autosave) this.game.saves.autosave()
  }

  private remembered(): boolean {
    return this.remember || this.autosave
  }
}
