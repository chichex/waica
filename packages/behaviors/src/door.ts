import { Component, type Entity } from '@waica/engine'
import { missingBlocker, reachArea2d, reachArea3d } from './door-reach.js'
import { Interactable } from './interactable.js'
import { isPlayer } from './player-identity.js'

/** How a player opens a door: by walking into it, or by pressing interact beside it. */
export type DoorTrigger = 'touch' | 'interact'

/** What `door-open` and `door-locked` carry on `game.events`. */
export interface DoorEvent {
  /** The door. */
  entity: Entity
  /** Who opened it or was refused; absent when code or its stat opened it. */
  by?: Entity
}

/**
 * A barrier that blocks the way until it opens (issue #201). Its sibling
 * Solid (2D) or solid Collider (3D) does the blocking; opening destroys the
 * door, so the way is clear. Not a Scene Transition: it never changes scene.
 *
 * With trigger:'touch' (the default) it opens when the player comes within
 * `reach` of its Solid or Collider; reach 0 means contact. With
 * trigger:'interact' it needs a sibling Interactable and opens from the
 * shared nearest-wins interact scan, like SceneTransition; the
 * Interactable's line is what a locked door says. Only the top-down and
 * isometric player roles run that scan, so it works in their 2D scenes,
 * not in the platformer nor in 3D.
 *
 * With a `key` it opens only while that stat holds at least `cost`, and
 * spends them when `consume` is on: a key is a Collectible that adds to the
 * same stat (ADR 0034). Without the keys it refuses — `lockedSound` and a
 * `door-locked` event, once per touch or per interact press.
 *
 * With an `openStat` it remembers it is open in that boolean stat, which is
 * session-scoped: a door that finds it true when it spawns is gone at once,
 * silently, so it stays open after a scene swap; one that sees it turn true
 * later opens, so code — a lever, a puzzle — opens it by setting the stat.
 */
export class Door extends Component {
  static override componentName = 'Door'
  static override params = {
    trigger: { label: 'Opens on', options: ['touch', 'interact'] },
    key: { label: 'Key stat', ref: 'stat' as const },
    cost: { label: 'Keys needed', min: 1, max: 99, step: 1 },
    consume: { label: 'Spends the keys' },
    reach: { label: 'Touch reach', min: 0, max: 2, step: 0.05 },
    openStat: { label: 'Open flag stat', ref: 'stat' as const },
    openSound: { label: 'Open sound', ref: 'sound' as const },
    lockedSound: { label: 'Locked sound', ref: 'sound' as const },
  }
  static override transient = ['touching', 'checked', 'openAtSpawn']

  trigger: DoorTrigger = 'touch'
  /** The stat that counts this door's keys; '' opens it without one. */
  key = ''
  /** How many keys it asks for. */
  cost = 1
  /** Whether opening spends `cost` from the key stat. */
  consume = true
  /** How close, in world units, the player must come to its Solid or Collider to touch it. */
  reach = 0.25
  /** A boolean stat it sets when it opens and that opens it when true; '' remembers nothing. */
  openStat = ''
  /** Sound played where the door stood when it opens. Empty plays nothing. */
  openSound = ''
  /** Sound played at the door when it refuses. Empty plays nothing. */
  lockedSound = ''

  /** Whether a player touched it on the last step: a locked door refuses once per touch. */
  private touching = false
  /** Whether the siblings it needs were checked (once, on its first update: they may be added after it). */
  private checked = false
  /** Whether openStat was already true when it spawned: it goes on its first update, without a sound. */
  private openAtSpawn = false

  override onReady(): void {
    this.openAtSpawn = this.flagSet()
  }

  override onUpdate(): void {
    // The frame that destroys the entity still iterates a copy of its components.
    if (!this.entity.alive) return
    if (this.openAtSpawn) {
      this.entity.destroy()
      return
    }
    if (!this.checked) this.checkSiblings()
    if (this.flagSet()) {
      this.open()
      return
    }
    if (this.trigger !== 'touch') return
    const player = this.touchingPlayer()
    const fresh = !this.touching
    this.touching = player !== null
    if (player) this.tryOpen(player, fresh)
  }

  override onInteract(initiator: Entity): void {
    if (this.trigger === 'interact') this.tryOpen(initiator, true)
  }

  /** Whether the keys it asks for are there right now; always, with no key. */
  get unlockable(): boolean {
    return this.key === '' || this.game.stats.count(this.key) >= this.cost
  }

  /**
   * Opens it now, whatever the keys, and spends none: sets openStat, plays
   * openSound where it stood, emits `door-open` and destroys the door. For
   * code that opens doors its own way.
   */
  open(by?: Entity): void {
    if (!this.entity.alive) return
    if (this.openStat) this.game.stats.set(this.openStat, true)
    const { x, y, z } = this.entity.position
    if (this.openSound) this.game.audio.play(this.openSound, { at: { x, y, z } })
    const event: DoorEvent = by ? { entity: this.entity, by } : { entity: this.entity }
    this.game.events.emit('door-open', event)
    this.entity.destroy()
  }

  /** `by` touched it or interacted with it: opens with the keys, else refuses when `fresh`. */
  private tryOpen(by: Entity, fresh: boolean): void {
    if (this.unlockable) {
      if (this.key !== '' && this.consume) this.game.stats.add(this.key, -this.cost)
      this.open(by)
      return
    }
    if (!fresh) return
    if (this.lockedSound) this.game.audio.play(this.lockedSound, { at: this.entity })
    const event: DoorEvent = { entity: this.entity, by }
    this.game.events.emit('door-locked', event)
  }

  private flagSet(): boolean {
    return this.openStat !== '' && this.game.stats.get(this.openStat) === true
  }

  /** The player within `reach` of the door's Solid (2D) or solid Collider (3D), or null. */
  private touchingPlayer(): Entity | null {
    const area = this.game.space === '3d' ? reachArea3d(this.entity, this.reach) : reachArea2d(this.entity, this.reach)
    return area ? (this.game.query.area(area, { exclude: this.entity, where: isPlayer })[0] ?? null) : null
  }

  private checkSiblings(): void {
    this.checked = true
    const missing = missingBlocker(this.entity, this.game.space)
    if (missing) {
      console.warn(`[waica] Door on "${this.entity.name}" has no ${missing}: it blocks nothing, and nobody can touch it.`)
    }
    if (this.trigger !== 'interact') return
    if (this.game.space === '3d') {
      console.warn(
        `[waica] Door on "${this.entity.name}" has trigger:"interact", which only the top-down and isometric ` +
          'players use, in 2D scenes; it will never open. Use trigger:"touch".',
      )
    } else if (!this.entity.has(Interactable)) {
      console.warn(
        `[waica] Door on "${this.entity.name}" has trigger:"interact" but no sibling Interactable; ` +
          'it will never open.',
      )
    }
  }
}
