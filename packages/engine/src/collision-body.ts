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
  /**
   * False keeps the body out of its entity's mirror: a Tilemap's Solids,
   * which stand on its grid with its cells (ADR 0062). Absent, it mirrors.
   */
  readonly mirrors?: boolean
}

/** What a mirror changes of a body: where it sits on its entity and its outline. */
export type BodyLayout = Pick<BodyComponent, 'offsetX' | 'offsetY' | 'width' | 'height' | 'shape' | 'points'>

/** A scene's render projection; null keeps logical and render space identical. */
type Projection = 'isometric' | null

/**
 * A body's layout mirrored across its entity's origin the way its art is,
 * along the screen's x axis (ADR 0062). Without a projection, its x offset
 * and each polygon point's x negate. In an isometric scene that mirror swaps
 * the two logical axes, so its offsets, its size and each point's
 * coordinates swap. A mirror is its own inverse: applied twice, it gives the
 * layout back.
 */
export function mirroredLayout(layout: BodyLayout, projection: Projection): BodyLayout {
  const { shape, points } = layout
  const polygon = shape === 'polygon'
  if (projection === 'isometric') {
    return {
      offsetX: layout.offsetY,
      offsetY: layout.offsetX,
      width: layout.height,
      height: layout.width,
      shape,
      points: polygon ? resolveCollisionPoints(points).map(([x, y]): CollisionPoint => [y, x]) : points,
    }
  }
  // 0 - x, not -x: a centered offset stays 0, never -0.
  return {
    offsetX: 0 - layout.offsetX,
    offsetY: layout.offsetY,
    width: layout.width,
    height: layout.height,
    shape,
    points: polygon ? resolveCollisionPoints(points).map(([x, y]): CollisionPoint => [0 - x, y]) : points,
  }
}

/**
 * Whether a mirror leaves a body's layout as it is: no polygon, and centered
 * on its entity's origin (isometric: on its diagonal, as wide as it is high).
 */
function mirrorKeeps(layout: BodyLayout, projection: Projection): boolean {
  if (layout.shape === 'polygon') return false
  if (projection !== 'isometric') return layout.offsetX === 0
  return layout.offsetX === layout.offsetY && layout.width === layout.height
}

/**
 * A body's layout as it reads now: mirrored while its entity is (ADR 0062).
 * `mirrored` asks how it would read with its entity mirrored or not. A body
 * a mirror leaves as it is, or one kept out of mirrors, never reads its
 * entity's mirror: a hot path the solver walks for every Solid.
 */
export function bodyLayout(component: BodyComponent, mirrored?: boolean): BodyLayout {
  if (component.mirrors === false) return component
  const { projection } = component.entity.game
  if (mirrorKeeps(component, projection)) return component
  return (mirrored ?? isMirrored(component.entity)) ? mirroredLayout(component, projection) : component
}

/**
 * A 2D body's shape in the world now, in Logical Coordinates: its entity's
 * position plus its offset. While its entity is mirrored (`isMirrored`: a
 * negative world x scale or a Clip Target drawn flipped, not both) its
 * layout mirrors across the entity's origin the way its art does
 * (`mirroredLayout`, ADR 0062); its entity's rotation and scale otherwise
 * never change it. What trigger dispatch, Spatial Queries and the Solid
 * solver read.
 */
export function collisionBody(component: BodyComponent): CollisionBody {
  const { position } = component.entity
  const layout = bodyLayout(component)
  return {
    x: position.x + layout.offsetX,
    y: position.y + layout.offsetY,
    width: layout.width,
    height: layout.height,
    shape: layout.shape,
    points: layout.points,
  }
}
