import { resolveCollisionPoints, type CollisionBody, type CollisionPoint, type CollisionShape } from './collision-shape.js'
import type { Entity } from './entity.js'
import { isMirrored } from './entity-mirror.js'

/** What a 2D body is read from: a Hitbox, a Solid or a DynamicBody. */
export interface BodyComponent {
  readonly entity: Entity
  readonly offsetX: number
  readonly offsetY: number
  readonly width: number
  readonly height: number
  readonly shape: CollisionShape
  /** Polygon vertices normalized against width/height; scene data may hold anything here. */
  readonly points: unknown
}

/**
 * A body's x offset as it reads it: negated while its entity is mirrored
 * (ADR 0062), so a box on the side the unmirrored art faces turns with it.
 */
export function bodyOffsetX(component: BodyComponent, mirrored = isMirrored(component.entity)): number {
  return mirrored ? -component.offsetX : component.offsetX
}

/** Each polygon point mirrored across the body's center: `[x, y]` reads as `[-x, y]`. */
function mirroredPoints(points: unknown): CollisionPoint[] {
  return resolveCollisionPoints(points).map(([x, y]): CollisionPoint => [-x, y])
}

/**
 * A 2D body's shape in the world now, in Logical Coordinates: its entity's
 * position plus its offset. While its entity is mirrored (`isMirrored`: a
 * negative world x scale or a Clip Target drawn flipped, not both) its x
 * offset and its polygon's points mirror across the entity's origin (ADR
 * 0062); its size, and its entity's rotation and scale otherwise, never
 * change it. What trigger dispatch, Spatial Queries and the Solid solver read.
 */
export function collisionBody(component: BodyComponent): CollisionBody {
  const mirrored = isMirrored(component.entity)
  const { entity, shape, points } = component
  return {
    x: entity.position.x + bodyOffsetX(component, mirrored),
    y: entity.position.y + component.offsetY,
    width: component.width,
    height: component.height,
    shape,
    points: mirrored && shape === 'polygon' ? mirroredPoints(points) : points,
  }
}
