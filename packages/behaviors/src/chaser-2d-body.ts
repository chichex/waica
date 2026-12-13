import { Hitbox, collisionBody, resolveSolidAxis, type CollisionBody, type Entity } from '@waica/engine'

/**
 * A 2D Chaser's body: the AABB of its sibling Hitbox where it stands now,
 * mirrored with its entity as every reader of a Hitbox reads it (ADR 0062);
 * the chassis default, on its position, if it has none.
 */
function chaserBody(entity: Entity): CollisionBody {
  const box = entity.get(Hitbox)
  if (!box) return { x: entity.position.x, y: entity.position.y, width: 0.9, height: 0.95, shape: 'rectangle' }
  const { x, y, width, height } = collisionBody(box)
  return { x, y, width, height, shape: 'rectangle' }
}

/**
 * Resolves a 2D Chaser's move along one axis through the engine's shared
 * Solid solver; true when a Solid stopped it. Its own module so Chaser, which
 * also chases in 3D (issue #181), reads no 2D component itself.
 */
export function resolveChaserAxis(entity: Entity, axis: 'x' | 'y', previous: number): boolean {
  return resolveSolidAxis({ entity, axis, previous, body: () => chaserBody(entity) })
}
