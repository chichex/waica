import { Component, type Entity } from '@waica/engine'
import { recordCollected, wasCollected } from './collected-record.js'

/**
 * Collected when its Hitbox mask dispatches an overlap: adds its value to a
 * stat, fires onCollect and destroys itself. Shipped collectibles target the
 * `player` layer; this handler deliberately does not recheck identity.
 *
 * With `remember` it stays collected (issue #300, ADR 0037): its name is
 * recorded in `game.saves.data.collected`, so neither a loaded Save nor
 * entering its scene again brings it back. With `autosave`, collecting it
 * also saves the game to the autosave slot.
 */
export class Collectible extends Component {
  static override componentName = 'Collectible'
  static override params = {
    value: { label: 'Value', min: 1, max: 100, step: 1 },
    stat: { label: 'Adds to stat', ref: 'stat' as const },
    remember: { label: 'Stays collected' },
    autosave: { label: 'Save on collect' },
  }

  value = 1
  /** Stat receiving the value ('' collects without counting anywhere). */
  stat = 'points'
  /** Stays collected: recorded in the session's progress, so it is saved and never comes back. */
  remember = false
  /** Saves the game to the autosave slot once collected; it stays collected too, or a load would count it twice. */
  autosave = false
  onCollect?: (value: number) => void
  private _stopWaiting: (() => void) | null = null

  override onReady(): void {
    if (!this.remembered()) return
    // Once its whole scene loaded, by name: collected before, this session or in the Save just loaded, it goes.
    this._stopWaiting = this.game.events.on('sceneLoaded', () => {
      this._stopWaiting?.()
      if (wasCollected(this.game, this.entity.name)) this.entity.destroy()
    })
  }

  override onDestroy(): void {
    this._stopWaiting?.()
  }

  override onCollide(_other: Entity): void {
    this.onCollect?.(this.value)
    if (this.stat) this.game.stats.add(this.stat, this.value)
    this.game.events.emit('collect', this.value)
    if (this.remembered()) recordCollected(this.game, this.entity.name)
    this.entity.destroy()
    if (this.autosave) this.game.saves.autosave()
  }

  private remembered(): boolean {
    return this.remember || this.autosave
  }
}
