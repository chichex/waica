import { Collider, Component, type Entity } from '@waica/engine'
import { colliderCentre } from './collider-centre.js'
import { logicalDirection } from './facing.js'
import { Health } from './health.js'
import { knockBackFrom } from './knockback-3d.js'
import { meleeArea2d, meleeLayer2d, meleeMask2d, wallBetween2d } from './melee-area-2d.js'

/** Whether a collision mask names a layer: `'*'` names every one. */
const maskNames = (mask: readonly string[], layer: string): boolean => mask.includes('*') || mask.includes(layer)

/**
 * 3D: whether a solid Collider crosses the line between two bodies' centres.
 * Whatever has a Health is no wall, so another enemy in between, or a crate
 * that breaks, covers nobody. Neither is what the attacker's centre touches:
 * without a Collider that is its origin, often on the floor or just in it,
 * and the ray would meet the floor before it left.
 */
function wallBetween3d(attacker: Entity, target: Entity): boolean {
  const from = colliderCentre(attacker, attacker.node.rotation.y)
  const to = colliderCentre(target, target.node.rotation.y)
  const line = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }
  const distance = Math.hypot(line.x, line.y, line.z)
  const { query } = attacker.game
  const touched = query.area({ shape: 'sphere', center: from, radius: 1e-3, colliders: 'all' })
  return query.ray(from, line, distance, { exclude: [attacker, ...touched], without: [Health] }) !== null
}

/**
 * A short frontal strike. Passive like a motor: state code decides when it
 * happens (the player's `attack` state) and calls strike(); this only knows
 * where the blow lands and who can be hurt by it. In a 2D scene the hit area
 * is a `range` × `width` rectangle in logical space, laid along the facing
 * the caller names from the attacker's hitbox — under the isometric
 * projection that is the diamond diagonal screen-east maps to, so "in front"
 * matches the screen — against every Hitbox whose layer the attacker's Hitbox
 * mask names (every layer without a Hitbox, issue #413). In a 3D scene
 * (issue #181) it is a `range` × `height` × `width` box in front of the
 * attacker's yaw, centred on its Collider (its origin without one), whatever
 * the prefab's origin convention, against every collider whose layer the
 * attacker's Collider mask names, and each body it hurts is pushed away at
 * `knockbackSpeed` for 0.15 s.
 *
 * It strikes through walls unless `blockedByWalls` is on: then a wall that
 * crosses the line between the two centres keeps the target safe. In 2D a
 * wall is any Solid but the two bodies' own, a One-way Solid only for a blow
 * coming down onto it; in 3D, any solid Collider whose entity has no Health.
 */
export class MeleeAttack extends Component {
  static override componentName = 'MeleeAttack'
  // No space marker: it strikes in both spaces (issue #181 CA-16), as the neutral behaviors declare nothing.
  static override displayName = 'Melee attack'
  static override params = {
    damage: { label: 'Damage', min: 0, max: 20, step: 1 },
    range: { label: 'Range', min: 0.5, max: 5, step: 0.5 },
    width: { label: 'Width', min: 0.5, max: 5, step: 0.5 },
    height: { label: 'Height (3D)', min: 0.5, max: 5, step: 0.5 },
    knockbackSpeed: { label: 'Knockback speed (3D)', min: 0, max: 30, step: 0.5 },
    blockedByWalls: { label: 'Blocked by walls' },
    swingSound: { label: 'Swing sound', ref: 'sound' as const },
  }

  damage = 1
  /** How far in front of the attacker the blow reaches, in world units. */
  range = 1
  /** How wide the blow is, across the facing. */
  width = 1
  /** How tall the blow is in a 3D scene, centred on the attacker's Collider. */
  height = 2
  /** How fast a 3D hit pushes the body it hurts away, in units per second, for 0.15 s. */
  knockbackSpeed = 8
  /** Whether a wall between the two centres keeps a target safe from the blow. */
  blockedByWalls = false
  /** Sound played on every swing. Empty plays nothing (CA-12). */
  swingSound = ''

  /**
   * Lands one blow: every other living entity with a Health inside the
   * strike area, on a layer the attacker's mask names, takes `damage` once,
   * with this entity as the source. In 2D the area lies along `facing` and
   * reads Hitboxes; an unknown or absent facing strikes nothing. In 3D
   * `facing` is ignored: the area lies along the yaw. Returns the entities
   * whose health actually dropped — a target still inside its invulnerability
   * window, or one that blocked the blow, is not counted.
   */
  strike(facing?: string): Entity[] {
    if (this.game.space === '3d') return this.strike3d()
    const direction = facing === undefined ? null : logicalDirection(facing, this.game.projection)
    if (!direction) return []
    // Positional like Health's hurtSound (CA-8): an off-camera NPC's swing
    // should attenuate and pan like the hit it causes, not play flat and
    // dead-centre while the damage it lands sounds correctly placed.
    if (this.swingSound) this.game.audio.play(this.swingSound, { at: this.entity })
    const area = meleeArea2d(this.entity, direction, { range: this.range, width: this.width })
    const mask = meleeMask2d(this.entity)
    const struck: Entity[] = []
    const targets = this.game.query.area(area, {
      with: [Health] as const,
      exclude: this.entity,
      where: (other) => maskNames(mask, meleeLayer2d(other)),
    })
    for (const other of this.uncovered(targets, wallBetween2d)) {
      // Query results are eager live references: an earlier target can destroy
      // a later one while this strike is still consuming its snapshot.
      if (!other.alive) continue
      const health = other.get(Health)
      const before = health.current
      health.damage(this.damage, this.entity)
      if (health.current < before) struck.push(other)
    }
    return struck
  }

  /** The 3D blow (issue #181 CA-16, CA-17): the box in front of the yaw, the mask, and the push on every body it hurt. */
  private strike3d(): Entity[] {
    if (this.swingSound) this.game.audio.play(this.swingSound, { at: this.entity })
    const yaw = this.entity.node.rotation.y
    const { x, y, z } = colliderCentre(this.entity, yaw)
    const half = this.range / 2
    const mask = this.entity.get(Collider)?.collidesWith ?? ['*']
    const targets = this.game.query.area(
      {
        shape: 'box',
        center: { x: x + Math.sin(yaw) * half, y, z: z + Math.cos(yaw) * half },
        size: { x: this.width, y: this.height, z: this.range },
        yaw: (yaw * 180) / Math.PI,
        colliders: 'all',
      },
      { with: [Health] as const, exclude: this.entity, where: (other) => maskNames(mask, other.get(Collider)?.layer ?? 'default') },
    )
    const struck: Entity[] = []
    for (const other of this.uncovered(targets, wallBetween3d)) {
      if (!other.alive) continue
      const health = other.get(Health)
      const before = health.current
      health.damage(this.damage, this.entity)
      if (health.current >= before) continue
      struck.push(other)
      knockBackFrom(other, this.entity, this.knockbackSpeed)
    }
    return struck
  }

  /**
   * The targets the blow reaches: with `blockedByWalls`, those no wall
   * covers. Asked before any is hurt, so a wall this blow breaks still covers.
   */
  private uncovered<T extends Entity>(targets: T[], wallBetween: (attacker: Entity, target: Entity) => boolean): T[] {
    return this.blockedByWalls ? targets.filter((target) => !wallBetween(this.entity, target)) : targets
  }
}
