import { collisionBody } from '../collision-body.js'
import { Component, type ComponentSpace } from '../component.js'
import {
  collisionBounds,
  resolveCollisionPoints,
  type CollisionPoint,
  type CollisionShape,
} from '../collision-shape.js'

/**
 * Static collider. Character motors (e.g. PlatformerMotor) collide against
 * every Solid in the scene. A one-way Solid stops only a body coming down
 * onto it from outside it: bodies pass through it moving up or sideways,
 * and a body already inside it falls out (ADR 0036). It stands still unless
 * something moves it with moveSolid, which carries and pushes the bodies
 * that opt in (ADR 0042). Its offset and polygon mirror across its
 * entity's origin while the entity is mirrored (ADR 0062), so a ramp placed
 * with a negative x scale rises the way it is drawn.
 *
 * TODO(H1): general dynamic bodies via Rapier; genre character controllers
 * stay hand-rolled so their game feel remains deterministic.
 */
export class Solid extends Component {
  static override componentName = 'Solid'
  static override space: ComponentSpace = '2d'
  static override params = {
    offsetX: { label: 'x offset' },
    offsetY: { label: 'y offset' },
    oneWay: { label: 'one-way' },
  }

  shape: CollisionShape = 'rectangle'
  width = 1
  height = 1
  offsetX = 0
  offsetY = 0
  /** Stops only a body moving down onto it from above: a platform you jump up through. */
  oneWay = false
  /** Polygon vertices normalized against width/height. */
  points: CollisionPoint[] = resolveCollisionPoints(undefined)

  /** Where it stands now, mirrored with its entity (ADR 0062). */
  private get bounds() {
    return collisionBounds(collisionBody(this))
  }

  get left(): number {
    return this.bounds.left
  }
  get right(): number {
    return this.bounds.right
  }
  get top(): number {
    return this.bounds.top
  }
  get bottom(): number {
    return this.bounds.bottom
  }
}
