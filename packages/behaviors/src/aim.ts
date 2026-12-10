import { isAnimationFacingProvider, type Entity, type Game, type Point3d } from '@waica/engine'
import { colliderCentre } from './collider-centre.js'
import { logicalDirection } from './facing.js'
import { PlatformerMotor } from './platformer-motor.js'

/**
 * The unit vector an entity faces (issue #201), for aiming shots. In 3D it
 * is the yaw's forward, like MeleeAttack. In 2D it is the PlatformerMotor's
 * facing, else the screen facing of a sibling that reports one (the grid
 * motors, Patrol) on the scene's logical plane, else east or west by the
 * sign of the entity's x scale: a turret faces west at scale [-1, 1].
 */
export function facingDirection(entity: Entity, game: Game): Point3d {
  if (game.space === '3d') {
    const yaw = entity.node.rotation.y
    return { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) }
  }
  const motor = entity.get(PlatformerMotor)
  if (motor) return { x: motor.facing < 0 ? -1 : 1, y: 0, z: 0 }
  const facing = screenFacingOf(entity)
  const logical = facing === undefined ? undefined : logicalDirection(facing, game.projection)
  if (logical) return { x: logical.x, y: logical.y, z: 0 }
  return { x: entity.scale.x < 0 ? -1 : 1, y: 0, z: 0 }
}

/** The screen facing the first sibling that reports one gives, if any. */
function screenFacingOf(entity: Entity): string | undefined {
  for (const component of entity.components) {
    if (isAnimationFacingProvider(component)) return component.getAnimationFacing()
  }
  return undefined
}

/** Where shots leave from and are aimed at: the Collider's centre in 3D, the origin in 2D. */
export function aimCentre(entity: Entity, game: Game): Point3d {
  if (game.space === '3d') return colliderCentre(entity, entity.node.rotation.y)
  const { x, y, z } = entity.position
  return { x, y, z }
}

/** The unit vector from one point to another, z left out in 2D; null when they coincide. */
export function directionBetween(from: Point3d, to: Point3d, game: Game): Point3d | null {
  const z = game.space === '3d' ? to.z - from.z : 0
  return unit({ x: to.x - from.x, y: to.y - from.y, z })
}

/** A vector scaled to length 1; null for a zero or non-finite one. */
export function unit({ x, y, z }: Point3d): Point3d | null {
  const length = Math.hypot(x, y, z)
  if (!(length > 0) || !Number.isFinite(length)) return null
  return { x: x / length, y: y / length, z: z / length }
}
