import * as THREE from 'three/webgpu'
import type { Entity } from './entity.js'
import { settleChild } from './entity-hierarchy.js'

/** A scene entity's position: `[x, y]` (z is 0) or `[x, y, z]`. */
export type PositionJson = [number, number] | [number, number, number]

/** The transform a scene or prefab entity declares, applied when it spawns. */
export interface TransformJson {
  /** `[x, y]` (z = 0) or `[x, y, z]`; in a 3D scene z is a world axis. */
  position?: PositionJson
  /** Euler angles in degrees, order XYZ, applied to the entity's node (3D scenes). */
  rotation?: [number, number, number]
  /** Per-axis scale of the entity's node. */
  scale?: [number, number, number]
}

/** A transform with every field given, as `authoredTransform` reads one back. */
export type FullTransformJson = Required<TransformJson> & { position: [number, number, number] }

const euler = new THREE.Euler()

/** Euler angles in degrees, order XYZ, as radians; the next call writes over it. */
export function eulerOf([x, y, z]: [number, number, number]): THREE.Euler {
  const rad = THREE.MathUtils.degToRad
  return euler.set(rad(x), rad(y), rad(z), 'XYZ')
}

/**
 * Applies a declared transform to an entity. A two-number position behaves
 * exactly as it always did (z = 0); `rotation` is converted from degrees and
 * `scale` replaces the node's unit scale. A child's declared transform is its
 * local one (ADR 0050): it is written there and the child placed at once.
 */
export function applyTransformJson(entity: Entity, json: TransformJson): void {
  const { position, rotation, scale } = json
  const local = entity.local
  if (local) {
    if (position) local.position.set(position[0], position[1], position[2] ?? 0)
    if (rotation) local.quaternion.setFromEuler(eulerOf(rotation))
    if (scale) local.scale.set(scale[0], scale[1], scale[2])
    settleChild(entity)
    return
  }
  applyWorldTransformJson(entity, json)
}

/**
 * Applies a transform in world space, whether the entity is a root or a
 * child; a child's next resolution takes it into its local transform, in the
 * frame its parent had when it was last placed (ADR 0050). What a drag in the
 * editor writes.
 */
export function applyWorldTransformJson(entity: Entity, json: TransformJson): void {
  const { position, rotation, scale } = json
  if (position) entity.position.set(position[0], position[1], position[2] ?? 0)
  if (rotation) entity.node.rotation.copy(eulerOf(rotation))
  if (scale) entity.node.scale.set(scale[0], scale[1], scale[2])
}

/**
 * The transform a scene declares for an entity as it stands: its world one
 * for a root, its local one for a child (ADR 0050). What the editor writes
 * back after a drag; rotation in degrees, order XYZ.
 */
export function authoredTransform(entity: Entity): FullTransformJson {
  const local = entity.local
  const source = local ?? { position: entity.position, scale: entity.node.scale }
  const rotation = entity.node.rotation
  const angles = local || rotation.order !== 'XYZ' ? euler.setFromQuaternion(local?.quaternion ?? entity.node.quaternion, 'XYZ') : euler.copy(rotation)
  const deg = THREE.MathUtils.radToDeg
  return {
    position: [source.position.x, source.position.y, source.position.z],
    rotation: [deg(angles.x), deg(angles.y), deg(angles.z)],
    scale: [source.scale.x, source.scale.y, source.scale.z],
  }
}
