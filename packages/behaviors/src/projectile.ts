import { Collider, Component, projectIsometric, type Entity, type Point3d } from '@waica/engine'
import { aimCentre, facingDirection, unit } from './aim.js'
import { Health, isBlockedEvent } from './health.js'

/** Whether a collision mask names a layer: `'*'` names every one. */
const maskNames = (mask: readonly string[], layer: string): boolean => mask.includes('*') || mask.includes(layer)

/**
 * A shot that flies straight on its own (issue #201): `speed` units per
 * second along its direction, until it hits something or has flown `range`.
 * It needs no physics body; it finds walls with `game.query.ray` along each
 * step (ADR 0035), so it never tunnels through one.
 *
 * - In 2D a Solid stops it. What it hurts is what its own Hitbox mask names:
 *   on an overlap with a Health it deals `damage` and is gone.
 * - In 3D the first solid Collider along its path stops it. That one takes
 *   `damage` when it has a Health and the shooter's Collider mask names its
 *   layer, the way MeleeAttack picks its targets.
 *
 * A Shooter spawns it and calls `launch(direction, shooter)`. The shooter is
 * never hit, and the first step sweeps from the shooter's centre, so a shot
 * fired point-blank into a wall dies at the wall. Placed in a scene by hand,
 * it flies along its entity's facing. The Health it hurts records the
 * projectile as the source, so the top-down and isometric players'
 * knockback pushes away from where it hit; it pushes nothing else. A target
 * whose components block the hit (`modifyDamage`) uses the shot up too, but
 * without `hitSound`: the `blocked` event, whose source is the projectile,
 * is where a game plays a sound of its own.
 *
 * One with no speed (0 or less) would never fly its range: it warns and is
 * gone on its first step.
 */
export class Projectile extends Component {
  static override componentName = 'Projectile'
  static override params = {
    speed: { label: 'Speed', min: 0.5, max: 60, step: 0.5 },
    damage: { label: 'Damage', min: 0, max: 20, step: 1 },
    range: { label: 'Range', min: 0.5, max: 100, step: 0.5 },
    hitSound: { label: 'Hit sound', ref: 'sound' as const },
  }
  static override transient = ['direction', 'shooter', 'travelled', 'origin']

  /** Units per second. */
  speed = 12
  /** Health it takes from what it hurts. */
  damage = 1
  /** How far it flies before it is gone, in world units. */
  range = 12
  /** Sound played where it hits something. Empty plays nothing; running out of range and a blocked hit are silent. */
  hitSound = ''

  /** The unit vector it flies along: launch() sets it, else its entity's facing. */
  direction: Point3d = { x: 1, y: 0, z: 0 }
  /** Who fired it, or null: never hit by its own shot. */
  shooter: Entity | null = null
  /** How far it has flown. */
  travelled = 0
  /** Where its next sweep starts when that is not where it is: the shooter's centre, for the first step. */
  private origin: Point3d | null = null

  override onReady(): void {
    this.direction = facingDirection(this.entity, this.game)
    this.face()
  }

  /**
   * Sends it along `direction` (z ignored in 2D; any length but zero), fired
   * by `shooter`. A zero direction keeps the one it had.
   */
  launch(direction: Point3d, shooter?: Entity): void {
    const flat = this.game.space === '3d' ? direction : { ...direction, z: 0 }
    this.direction = unit(flat) ?? this.direction
    this.shooter = shooter ?? null
    this.origin = shooter ? aimCentre(shooter, this.game) : null
    this.face()
  }

  override onUpdate(dt: number): void {
    if (!this.entity.alive) return
    if (!(this.speed > 0)) {
      console.warn(`[waica] Projectile on "${this.entity.name}": its speed is not above 0, so it is gone.`)
      this.entity.destroy()
      return
    }
    const step = Math.max(0, Math.min(this.speed * dt, this.range - this.travelled))
    if (this.sweep(step)) return
    const { position } = this.entity
    position.x += this.direction.x * step
    position.y += this.direction.y * step
    position.z += this.direction.z * step
    this.travelled += step
    if (this.travelled >= this.range) this.entity.destroy()
  }

  /** 2D: its Hitbox overlaps `other`, which its mask names. */
  override onCollide(other: Entity): void {
    if (!this.entity.alive || other === this.shooter) return
    this.hit(other)
  }

  /** Deals `damage` to `target` when it has a Health, plays `hitSound` where it is unless the target blocked it, and is gone. */
  hit(target: Entity | null): void {
    if (!this.entity.alive) return
    const blocked = target?.alive ? this.strike(target) : false
    const { x, y, z } = this.entity.position
    if (this.hitSound && !blocked) this.game.audio.play(this.hitSound, { at: { x, y, z } })
    this.entity.destroy()
  }

  /**
   * Deals `damage` to `target`'s Health, if it has one, and returns whether
   * the target blocked it. `Health.damage` returns nothing, so this listens
   * for `blocked` while it runs, and only for this shot on this target: a
   * handler may hurt something else meanwhile.
   */
  private strike(target: Entity): boolean {
    let blocked = false
    const stopListening = this.game.events.on('blocked', (event) => {
      if (isBlockedEvent(event) && event.entity === target && event.source === this.entity) blocked = true
    })
    try {
      target.get(Health)?.damage(this.damage, this.entity)
    } finally {
      stopListening()
    }
    return blocked
  }

  /** Whether a wall lies within `step` ahead: it moves there, strikes it and is gone. */
  private sweep(step: number): boolean {
    const here = this.entity.position
    const from = this.origin ?? { x: here.x, y: here.y, z: here.z }
    const length = step + Math.hypot(here.x - from.x, here.y - from.y, here.z - from.z)
    this.origin = null
    const exclude = this.shooter ? [this.entity, this.shooter] : this.entity
    if (this.game.space === '3d') {
      const wall = this.game.query.ray(from, this.direction, length, { exclude })
      if (!wall) return false
      here.set(wall.point.x, wall.point.y, wall.point.z)
      this.hit(this.hurts(wall.entity) ? wall.entity : null)
      return true
    }
    const wall = this.game.query.ray(from.x, from.y, this.direction.x, this.direction.y, length, { exclude })
    if (!wall) return false
    here.x = wall.point.x
    here.y = wall.point.y
    this.hit(null)
    return true
  }

  /** 3D: whether the shooter's Collider mask names `target`'s layer (every layer without a shooter or a Collider). */
  private hurts(target: Entity): boolean {
    const mask = this.shooter?.get(Collider)?.collidesWith ?? ['*']
    return maskNames(mask, target.get(Collider)?.layer ?? 'default')
  }

  /** Turns its art along the flight: mirrored when it flies left on screen in 2D, yawed along it in 3D. */
  private face(): void {
    const { x, y, z } = this.direction
    if (this.game.space === '3d') {
      if (x !== 0 || z !== 0) this.entity.node.rotation.y = Math.atan2(x, z)
      return
    }
    // Isometric directions are logical: left on screen is where lx - ly < 0.
    const screenX = this.game.projection === 'isometric' ? projectIsometric(x, y).x : x
    const size = Math.abs(this.entity.scale.x)
    this.entity.scale.x = screenX < 0 ? -size : size
  }
}
