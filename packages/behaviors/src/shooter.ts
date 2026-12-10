import { Component, type Entity, type Point3d } from '@waica/engine'
import { aimCentre, directionBetween, facingDirection } from './aim.js'
import { isPlayer } from './player-identity.js'
import { Projectile } from './projectile.js'

/** Where a Shooter points its shots: along its facing, or at the player it sees. */
export type ShooterAim = 'facing' | 'player'

/**
 * Fires a projectile prefab (issue #201). With an `action` it fires when
 * that Action is pressed, at most once per `cooldown`: the player's gun.
 * Without one it fires on its own every `cooldown` seconds while a player is
 * within `range`: a turret.
 *
 * Each shot is the `projectile` prefab, spawned `muzzle` units ahead and
 * launched through its Projectile with this entity as the shooter. `aim`
 * says where it goes: `'facing'` along the entity's facing (see
 * facingDirection), `'player'` at the nearest player within `range`, or
 * along the facing when there is none.
 */
export class Shooter extends Component {
  static override componentName = 'Shooter'
  // The facing it fires along is the one the state code set this frame.
  static override updateAfter: readonly string[] = ['StateMachine']
  static override params = {
    projectile: { label: 'Projectile prefab', ref: 'prefab' as const },
    action: { label: 'Fire action', ref: 'action' as const },
    aim: { label: 'Aim', options: ['facing', 'player'] },
    range: { label: 'Range', min: 0, max: 50, step: 0.5 },
    cooldown: { label: 'Cooldown', min: 0, max: 10, step: 0.05 },
    muzzle: { label: 'Muzzle offset', min: 0, max: 5, step: 0.1 },
    shotSound: { label: 'Shot sound', ref: 'sound' as const },
  }
  static override transient = ['remaining', 'shots', 'warned']

  /** The prefab each shot spawns; it needs a Projectile. */
  projectile = ''
  /** The Action that fires it; '' fires on its own while a player is within range. */
  action = ''
  aim: ShooterAim = 'facing'
  /** How near a player must be to be aimed at, or to set an automatic shooter off. */
  range = 8
  /** Seconds between shots. */
  cooldown = 0.5
  /** How far ahead of its centre a shot appears. */
  muzzle = 0.6
  /** Sound played on every shot. Empty plays nothing. */
  shotSound = ''

  /** Seconds until it can fire again. */
  private remaining = 0
  /** Shots fired, for naming them. */
  private shots = 0
  /** Whether it already warned that it cannot fire. */
  private warned = false

  override onUpdate(dt: number): void {
    this.remaining = Math.max(0, this.remaining - dt)
    if (this.remaining > 0 || !this.entity.alive) return
    if (this.action) {
      // Not gated on `consumed`: a role that also listens to the press (an
      // input:shoot transition) does not stop the shot.
      if (!this.game.input.justPressed(this.action)) return
      this.game.input.consume(this.action)
      this.fire()
      return
    }
    if (this.playerInRange()) this.fire()
  }

  /** Fires one shot now, whatever the cooldown, and starts it again. Returns the projectile, or null when it could not fire. */
  fire(): Entity | null {
    const from = aimCentre(this.entity, this.game)
    const target = this.aim === 'player' ? this.playerInRange() : null
    const direction = (target && directionBetween(from, aimCentre(target, this.game), this.game)) ?? facingDirection(this.entity, this.game)
    const shot = this.spawnShot(from, direction)
    if (!shot) return null
    this.remaining = this.cooldown
    shot.get(Projectile)?.launch(direction, this.entity)
    if (this.shotSound) this.game.audio.play(this.shotSound, { at: this.entity })
    return shot
  }

  /** The nearest player within `range`, or null. */
  private playerInRange(): Entity | null {
    const filter = { exclude: this.entity, where: isPlayer, maxDistance: this.range }
    const { x, y, z } = this.entity.position
    return this.game.space === '3d' ? this.game.query.nearest({ x, y, z }, filter) : this.game.query.nearest(x, y, filter)
  }

  /** The `projectile` prefab, spawned `muzzle` ahead along `direction`; null (warning once) when it cannot be. */
  private spawnShot(from: Point3d, direction: Point3d): Entity | null {
    const at = { x: from.x + direction.x * this.muzzle, y: from.y + direction.y * this.muzzle, z: from.z + direction.z * this.muzzle }
    const position: [number, number, number] | [number, number] = this.game.space === '3d' ? [at.x, at.y, at.z] : [at.x, at.y]
    const shot = this.projectile
      ? this.game.spawnPrefab(this.projectile, { name: `${this.entity.name}-shot-${this.shots + 1}`, position })
      : null
    if (shot) {
      this.shots += 1
      if (!shot.has(Projectile)) this.warnOnce(`the prefab "${this.projectile}" has no Projectile, so its shots do not move`)
      return shot
    }
    this.warnOnce(this.projectile ? `there is no prefab "${this.projectile}", so it never fires` : 'no projectile prefab is set, so it never fires')
    return null
  }

  private warnOnce(problem: string): void {
    if (this.warned) return
    this.warned = true
    console.warn(`[waica] Shooter on "${this.entity.name}": ${problem}.`)
  }
}
