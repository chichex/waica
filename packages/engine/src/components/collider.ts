import { Component, type ComponentSpace, type ParamSpec } from '../component.js'
import type { Vec3Json } from '../scene-camera-3d.js'
import { EXTRA_SHAPE_ITEM, type ExtraColliderShape } from './collider-shapes.js'

const MIN_AUTHORED_SIZE = 0.01

export type ColliderShape = 'box' | 'sphere' | 'capsule' | 'cylinder' | 'mesh' | 'hull'

export const COLLIDER_SHAPES: readonly ColliderShape[] = ['box', 'sphere', 'capsule', 'cylinder', 'mesh', 'hull']

/** The shapes taken from the glb that the entity's Model draws, instead of from the Collider's own sizes (issue #466). */
export const MODEL_COLLIDER_SHAPES: readonly ColliderShape[] = ['mesh', 'hull']

/**
 * The 3D scene's collision shape (ADR 0028), Rapier's model: alone on an
 * entity it is a fixed wall or floor, created at the entity's position and
 * rotation scaled by `entity.scale`, and moving the entity later does not
 * move it. With a `RigidBody` beside it, it is the body that falls, bounces
 * or walks. With `MovingPlatform` beside a solid Collider, it is a
 * kinematic platform that translates along a path without a RigidBody.
 * `sensor: true` makes it a trigger instead — it detects and never
 * pushes — with the 2D Hitbox's `layer` and `collidesWith` semantics (ADR
 * 0016); with the default mask (`['*']`) a sensor is not told about fixed
 * solid colliders (the level's walls and floors), as a Hitbox never sees a
 * Solid — a mask that names their layer still is. `size` is a box's full
 * extents; `radius` a sphere's, capsule's or cylinder's; `height` the total
 * height of a cylinder or a capsule, a capsule's at least twice its radius;
 * `offset` is in the entity's local frame. A Collider in a 2D scene creates
 * nothing; one whose params Rapier cannot take creates no body and warns once
 * (`validate_project` reports them as `invalid-collider-param`).
 *
 * `passesThrough` names the layers a solid body goes through (ADR 0097): it
 * and a solid body of one of them do not stop or push each other, whichever
 * of the two names the other. Its values are `collidesWith`'s, `'*'`
 * included, and both it and `layer` are read live. `default` is the layer of
 * everything that names no other, walls and floors included.
 *
 * Two shapes come from the glb that the entity's `Model` draws (ADR 0070), so
 * they have no size of their own: `mesh` is its triangles, for the fixed things
 * and the sensors of the level, and creates no body beside a `RigidBody`
 * or on a solid `MovingPlatform`;
 * `hull` is its convex hull, for something that moves. The body appears when
 * the file arrives: a scene awaits `game.assets.ready()` before its first
 * step, or a character falls through the level it still loads. A `mesh` is a
 * surface with no inside: what is all within it touches nothing.
 *
 * `shapes` adds shapes to the same body (ADR 0072), so a table is one entity:
 * its top is the Collider's own shape and each leg an extra one, with its
 * sizes, its `offset` and its `rotation`. They share everything else with the
 * Collider, and one bad shape leaves the entity with no body. A kinematic body
 * walks with its own shape alone: the extra ones go with it, solid or sensor
 * to everything else, and never stop its walk.
 *
 * `enabled: false` takes the body out of the world until the game turns it on
 * again (issue #573): it stops nobody, nothing stops it and nothing finds it,
 * while its entity goes on. It comes back where the entity is, a dynamic one
 * at rest.
 */
export class Collider extends Component {
  static override componentName = 'Collider'
  static override space: ComponentSpace = '3d'
  static override params = {
    shape: { label: 'Shape', options: [...COLLIDER_SHAPES] },
    size: { label: 'Size', kind: 'vector3', min: MIN_AUTHORED_SIZE },
    radius: { label: 'Radius', min: MIN_AUTHORED_SIZE, step: 0.05 },
    height: { label: 'Height', min: MIN_AUTHORED_SIZE, step: 0.05 },
    offset: { label: 'Offset', kind: 'vector3' },
    shapes: { label: 'Extra Shapes', kind: 'list', item: EXTRA_SHAPE_ITEM },
    enabled: { label: 'Enabled' },
    sensor: { label: 'Sensor' },
    layer: { label: 'Collision Layer' },
    collidesWith: { label: 'Collision Mask', kind: 'string-list' },
    passesThrough: { label: 'Passes Through', kind: 'string-list' },
    friction: { label: 'Friction', min: 0, max: 1, step: 0.05 },
    restitution: { label: 'Restitution', min: 0, max: 1, step: 0.05 },
  } satisfies Record<string, ParamSpec>

  shape: ColliderShape = 'box'
  /** A box's full extents `[x, y, z]`. */
  size: Vec3Json = [1, 1, 1]
  /** A sphere's, capsule's or cylinder's radius. */
  radius = 0.5
  /** A capsule's or cylinder's total end-to-end height. */
  height = 1.8
  /** Where the shape sits in the entity's local frame. */
  offset: Vec3Json = [0, 0, 0]
  /** More shapes of the same body, each a box, a sphere, a capsule or a cylinder with a place of its own. */
  shapes: ExtraColliderShape[] = []
  /** A trigger: detects overlaps, never pushes or is pushed. */
  sensor = false
  /** One exact, case-sensitive `^[a-z][a-z0-9-]*$` membership name. */
  layer = 'default'
  /** Outgoing layer interest for `onCollide`; `'*'` means every valid layer and `[]` means none. */
  collidesWith: string[] = ['*']
  /** Layers whose solid bodies neither block this one nor are blocked by it; `'*'` means every valid layer. */
  passesThrough: string[] = []
  friction = 0.5
  restitution = 0
  /**
   * @internal The game turned the body on and no step has had it yet: a dynamic
   * body starts at rest instead of with its `RigidBody.velocity`.
   */
  _turnedOn = false
  private _enabled = true

  /** Whether the entity has its body. Live: the body leaves, or comes back, as this is assigned. */
  get enabled(): boolean {
    return this._enabled
  }

  set enabled(value: boolean) {
    if (value === this._enabled) return
    this._enabled = value
    if (value) this._turnedOn = true
    // Props are assigned before the component is on its entity: `onReady` builds the body then.
    if (this.entity?.get(Collider) === this) this.game.physics.attach(this.entity)
  }

  override onReady(): void {
    this.game.physics.attach(this.entity)
  }

  override onDestroy(): void {
    this.game.physics.detach(this.entity)
  }
}
