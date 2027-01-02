import { Collider, colliderShapes, Solid, THREE, type CollisionBody, type Entity, type PlacedColliderShape, type QueryVolume3d } from '@waica/engine'
import { localColliderCentre, modelColliderBounds, turnedPoint } from './collider-centre.js'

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

/** A box in an entity's axes: by its centre and its size, not its corners, so a single shape keeps its exact sizes. */
interface Extents {
  readonly centre: THREE.Vector3
  readonly size: THREE.Vector3
}

/** The size of a shape along its own axes: round at any scale, as the engine builds it. */
function sizeOf(shape: PlacedColliderShape): THREE.Vector3 {
  switch (shape.shape) {
    case 'box':
      return new THREE.Vector3(...shape.size)
    case 'sphere':
      return new THREE.Vector3().setScalar(2 * shape.radius)
    case 'capsule':
    case 'cylinder':
      return new THREE.Vector3(2 * shape.radius, shape.height, 2 * shape.radius)
  }
}

/** The box around a shape, turned as it is. */
function extentsOf(shape: PlacedColliderShape): Extents {
  const turn = new THREE.Matrix4().makeRotationFromQuaternion(shape.rotation)
  const box = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(), sizeOf(shape)).applyMatrix4(turn)
  return { centre: new THREE.Vector3(...shape.offset), size: box.getSize(new THREE.Vector3()) }
}

const boxOf = ({ centre, size }: Extents): THREE.Box3 => new THREE.Box3().setFromCenterAndSize(centre, size)

/** The box around two others. */
function around(a: Extents, b: Extents): Extents {
  const box = boxOf(a).union(boxOf(b))
  return { centre: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()) }
}

/** The box around the shape that an entity's Collider takes from its Model; null while that has none. */
function modelExtents(entity: Entity): Extents | null {
  const bounds = modelColliderBounds(entity)
  if (!bounds) return null
  const { x, y, z } = localColliderCentre(entity)
  const scale = new THREE.Vector3(Math.abs(entity.scale.x), Math.abs(entity.scale.y), Math.abs(entity.scale.z))
  return { centre: new THREE.Vector3(x, y, z), size: bounds.getSize(new THREE.Vector3()).multiply(scale) }
}

/** The box around every shape of an entity's Collider, in the entity's axes at its scale; null while the Model it takes its own from has none, and for a shape with sizes when its `offset` is no place. */
function colliderExtents(entity: Entity, collider: Collider): Extents | null {
  const { own, extras } = colliderShapes(collider)
  const extents = own ? extentsOf(own) : modelExtents(entity)
  return extents && extras.map(extentsOf).reduce(around, extents)
}

/**
 * Where a player touches a door in a 3D scene: the box around the door's
 * solid Collider — scaled by the entity, turned by its yaw — grown by
 * `reach` on every side. It reads every collider, solid ones included, since
 * a character is one. Any other shape counts as the box around it, and
 * several as the box around them all (ADR 0072). Null without a solid
 * Collider that is on, while the Model it takes its shape from loads, and for a shape
 * with sizes whose `offset` is not three numbers.
 */
export function reachArea3d(entity: Entity, reach: number): QueryVolume3d | null {
  const collider = entity.get(Collider)
  if (!collider || collider.sensor || !collider.enabled) return null
  const yaw = entity.node.rotation.y
  const extents = colliderExtents(entity, collider)
  if (!extents) return null
  const { centre, size } = extents
  const grow = 2 * (reach + CONTACT_GAP_3D)
  return {
    shape: 'box',
    center: turnedPoint(entity, centre, yaw),
    size: { x: size.x + grow, y: size.y + grow, z: size.z + grow },
    yaw: (yaw * 180) / Math.PI,
    colliders: 'all',
  }
}
