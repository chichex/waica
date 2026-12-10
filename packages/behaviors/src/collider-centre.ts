import { Collider, type Entity } from '@waica/engine'

/**
 * Where an entity's Collider sits in the world (issue #181, maintainer
 * decision): its origin plus the Collider's `offset`, scaled and turned by
 * `yaw` (radians about +y); the origin itself with no Collider.
 */
export function colliderCentre(entity: Entity, yaw: number): { x: number; y: number; z: number } {
  const { x, y, z } = entity.position
  const offset = entity.get(Collider)?.offset ?? [0, 0, 0]
  const [ox, oy, oz] = [offset[0] * entity.scale.x, offset[1] * entity.scale.y, offset[2] * entity.scale.z]
  return { x: x + ox * Math.cos(yaw) + oz * Math.sin(yaw), y: y + oy, z: z - ox * Math.sin(yaw) + oz * Math.cos(yaw) }
}
