import { Collider, Model, MODEL_COLLIDER_SHAPES, type Entity, type Point3d, type THREE } from '@waica/engine'

/**
 * The box around the shape that an entity's Collider takes from its Model
 * (issue #466), in the entity's frame before its scale. Null for a Collider
 * with sizes of its own, and while the Model's file loads or when it has no
 * triangles: there is no body to measure then.
 */
export function modelColliderBounds(entity: Entity): THREE.Box3 | null {
  const collider = entity.get(Collider)
  if (!collider || !MODEL_COLLIDER_SHAPES.includes(collider.shape)) return null
  const bounds = entity.game.assets.modelGeometry(entity.get(Model)?.src ?? '')?.bounds
  return bounds && !bounds.isEmpty() ? bounds : null
}

/** The centre of a Collider's own shape in its entity's axes, at its scale, from where the entity is. */
export function localColliderCentre(entity: Entity): Point3d {
  const { scale } = entity
  const offset = entity.get(Collider)?.offset ?? [0, 0, 0]
  const bounds = modelColliderBounds(entity)
  const within = bounds ? { x: (bounds.min.x + bounds.max.x) / 2, y: (bounds.min.y + bounds.max.y) / 2, z: (bounds.min.z + bounds.max.z) / 2 } : { x: 0, y: 0, z: 0 }
  return { x: (offset[0] + within.x) * scale.x, y: (offset[1] + within.y) * scale.y, z: (offset[2] + within.z) * scale.z }
}

/** A point in an entity's axes, from where it is, as a point of the world, for an entity turned by `yaw` (radians about +y). */
export function turnedPoint(entity: Entity, { x: ox, y: oy, z: oz }: Point3d, yaw: number): Point3d {
  const { x, y, z } = entity.position
  return { x: x + ox * Math.cos(yaw) + oz * Math.sin(yaw), y: y + oy, z: z - ox * Math.sin(yaw) + oz * Math.cos(yaw) }
}

/**
 * Where an entity's Collider sits in the world (issue #181, maintainer
 * decision): its origin plus the Collider's `offset`, scaled and turned by
 * `yaw` (radians about +y); the origin itself with no Collider. One that
 * takes its Model's shape sits at the centre of the box around it, and one
 * with extra shapes where its own is (ADR 0072).
 */
export function colliderCentre(entity: Entity, yaw: number): Point3d {
  return turnedPoint(entity, localColliderCentre(entity), yaw)
}
