import { RigidBody, type Entity } from '@waica/engine'
import { turnYawToward } from './facing-3d.js'
import { knockbackVelocity, type PlanarVelocity } from './knockback-3d.js'
import type { RouteFollow } from './route-3d.js'

/** How fast a 3D Patrol, Chaser or enemy turns to face its walk, in degrees per second (CharacterMotor's default). */
export const MOVER_TURN_SPEED = 540

/** Applies the selected Route intent during the mover update, so a later brake still wins. */
export function driveRoute3d(entity: Entity, follow: RouteFollow | null, { speed, dt }: { speed: number; dt: number }): void {
  const { maneuver, way } = follow ?? {}
  if (maneuver && (!maneuver.launch || maneuver.launch())) drive3d(entity, maneuver.velocity, dt)
  else drive3d(entity, { x: (way?.x ?? 0) * speed, z: (way?.z ?? 0) * speed }, dt)
}

/**
 * Asks `entity`'s kinematic body for `velocity` on the ground plane and turns
 * its yaw toward it (issue #181 CA-19): the engine's character controller
 * does the moving, so gravity, steps and walls are its. A knockback in
 * progress wins over `velocity` and turns nothing. False, changing nothing,
 * without a kinematic body.
 */
export function drive3d(entity: Entity, velocity: PlanarVelocity, dt: number): boolean {
  const body = entity.get(RigidBody)
  if (body?.type !== 'kinematic') return false
  const push = knockbackVelocity(entity)
  body.desiredVelocity = push ? { ...push } : { x: velocity.x, z: velocity.z }
  if (!push) turnYawToward(entity.node, velocity.x, velocity.z, MOVER_TURN_SPEED, dt)
  return true
}
