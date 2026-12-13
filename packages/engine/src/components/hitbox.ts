import { Component, type ComponentSpace } from '../component.js'
import {
  resolveCollisionPoints,
  type CollisionPoint,
  type CollisionShape,
} from '../collision-shape.js'

/**
 * Trigger collider. A pair is tested when either Hitbox's Collision Mask
 * names the other's Collision Layer; only each interested owner receives
 * `onCollide`. Spatial Queries ignore categories. For static physical
 * collision see Solid. Its offset and polygon are authored on the side its
 * entity's unmirrored art faces, and mirror across the entity's origin while
 * the entity is mirrored (`isMirrored`, ADR 0062): a sword box at `offsetX`
 * 0.5 stands on whichever side its character faces.
 */
export class Hitbox extends Component {
  static override componentName = 'Hitbox'
  static override space: ComponentSpace = '2d'
  static override params = {
    layer: { label: 'Collision Layer' },
    collidesWith: { label: 'Collision Mask', kind: 'string-list' as const },
    offsetX: { label: 'x offset' },
    offsetY: { label: 'y offset' },
  }

  /** One exact, case-sensitive `^[a-z][a-z0-9-]*$` membership name. */
  layer = 'default'
  /** Outgoing layer interest; `'*'` means every valid layer and `[]` means none. */
  collidesWith: string[] = ['*']
  shape: CollisionShape = 'rectangle'
  width = 1
  height = 1
  offsetX = 0
  offsetY = 0
  /** Polygon vertices normalized against width/height. */
  points: CollisionPoint[] = resolveCollisionPoints(undefined)
}
