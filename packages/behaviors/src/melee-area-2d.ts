// What a 2D melee blow reads (MeleeAttack in a 2D scene). Its own module so
// MeleeAttack, which strikes in both spaces, reads no 2D component itself
// (issue #181).
import { Hitbox, collisionBody, type CollisionBody, type CollisionPoint, type Entity } from '@waica/engine'

/**
 * Where a body stands: the centre of its own Hitbox, offset and mirrored with
 * its entity (ADR 0062), so an offset body is read where it stands and not at
 * its transform. An entity without one stands at its position.
 */
function bodyCentre(entity: Entity): { x: number; y: number } {
  const box = entity.get(Hitbox)
  return box ? collisionBody(box) : entity.position
}

/**
 * Where the blow lands: the oriented `range` × `width` rectangle in front of
 * the attacker along the logical `direction`, as a unit-scaled polygon.
 * Anchored on where the attacker's body stands, as every target is read.
 */
export function meleeArea2d(
  attacker: Entity,
  direction: { x: number; y: number },
  extent: { range: number; width: number },
): CollisionBody {
  const anchor = bodyCentre(attacker)
  const { x: dx, y: dy } = direction
  const along = { x: (dx * extent.range) / 2, y: (dy * extent.range) / 2 }
  const across = { x: (-dy * extent.width) / 2, y: (dx * extent.width) / 2 }
  const points: CollisionPoint[] = [
    [-along.x - across.x, -along.y - across.y],
    [along.x - across.x, along.y - across.y],
    [along.x + across.x, along.y + across.y],
    [-along.x + across.x, -along.y + across.y],
  ]
  return {
    x: anchor.x + along.x,
    y: anchor.y + along.y,
    width: 1,
    height: 1,
    shape: 'polygon',
    points,
  }
}

/** The layers a blow hurts: the attacker's Hitbox mask, or every one without a Hitbox. */
export const meleeMask2d = (attacker: Entity): readonly string[] => attacker.get(Hitbox)?.collidesWith ?? ['*']

/** The layer a target is hurt on: its Hitbox's. */
export const meleeLayer2d = (target: Entity): string => target.get(Hitbox)?.layer ?? 'default'

/**
 * Whether a Solid, a Tilemap's cells included, crosses the line between where
 * two bodies stand; their own do not count. A One-way Solid does only where
 * the ray stops at one: coming down onto its top.
 */
export function wallBetween2d(attacker: Entity, target: Entity): boolean {
  const from = bodyCentre(attacker)
  const to = bodyCentre(target)
  const dx = to.x - from.x
  const dy = to.y - from.y
  return attacker.game.query.ray(from.x, from.y, dx, dy, Math.hypot(dx, dy), { exclude: [attacker, target] }) !== null
}
