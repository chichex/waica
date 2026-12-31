import { Collider, Solid, type CollisionBody, type Entity, type QueryVolume3d, type Vec3Json } from '@waica/engine'
import { colliderCentre, modelColliderBounds } from './collider-centre.js'

/**
 * How far apart contact leaves a character and a solid Collider in 3D: the
 * engine's character controller keeps a 0.01 skin, and this is a little
 * more. A door's 3D reach counts from there, so reach 0 means contact, as
 * a flush Hitbox does in 2D.
 */
const CONTACT_GAP_3D = 0.02

/**
 * What blocks the way for a door in a scene of `space`, by name, when the
 * door lacks it: a Solid (2D) or a solid Collider (3D). Null when it has it.
 */
export function missingBlocker(entity: Entity, space: '2d' | '3d'): string | null {
  if (space === '3d') return entity.get(Collider)?.sensor === false ? null : 'solid Collider'
  return entity.has(Solid) ? null : 'Solid'
}

/**
 * Where a player touches a door in a 2D scene: the bounds of the door's
 * Solid grown by `reach` on every side, in logical coordinates. A player's
 * Hitbox inside it touches the door. Null without a Solid.
 */
export function reachArea2d(entity: Entity, reach: number): CollisionBody | null {
  const solid = entity.get(Solid)
  if (!solid) return null
  const { left, right, top, bottom } = solid
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    width: right - left + 2 * reach,
    height: top - bottom + 2 * reach,
  }
}

/** The size of the box around an entity's Collider along its own axes, at the entity's scale; null while the Model it takes its shape from has none. */
function colliderExtents(entity: Entity, collider: Collider): Vec3Json | null {
  const [sx, sy, sz] = [Math.abs(entity.scale.x), Math.abs(entity.scale.y), Math.abs(entity.scale.z)]
  const diameter = 2 * collider.radius
  switch (collider.shape) {
    case 'box':
      return [Math.abs(collider.size[0] * sx), Math.abs(collider.size[1] * sy), Math.abs(collider.size[2] * sz)]
    case 'sphere':
      return [diameter * sx, diameter * sy, diameter * sz]
    case 'capsule':
      return [diameter * sx, collider.height * sy, diameter * sz]
    case 'cylinder': {
      // Round at any scale, as the engine builds it.
      const wide = diameter * Math.max(sx, sz)
      return [wide, collider.height * sy, wide]
    }
    case 'mesh':
    case 'hull': {
      const bounds = modelColliderBounds(entity)
      if (!bounds) return null
      const { min, max } = bounds
      return [(max.x - min.x) * sx, (max.y - min.y) * sy, (max.z - min.z) * sz]
    }
  }
}

/**
 * Where a player touches a door in a 3D scene: the box around the door's
 * solid Collider — scaled by the entity, turned by its yaw — grown by
 * `reach` on every side. It reads every collider, solid ones included, since
 * a character is one. Any other shape counts as the box around it. Null
 * without a solid Collider, and while the Model it takes its shape from loads.
 */
export function reachArea3d(entity: Entity, reach: number): QueryVolume3d | null {
  const collider = entity.get(Collider)
  if (!collider || collider.sensor) return null
  const yaw = entity.node.rotation.y
  const extents = colliderExtents(entity, collider)
  if (!extents) return null
  const [x, y, z] = extents
  const grow = 2 * (reach + CONTACT_GAP_3D)
  return {
    shape: 'box',
    center: colliderCentre(entity, yaw),
    size: { x: x + grow, y: y + grow, z: z + grow },
    yaw: (yaw * 180) / Math.PI,
    colliders: 'all',
  }
}
