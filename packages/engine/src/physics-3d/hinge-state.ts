import type { RigidBody } from '../components/rigid-body.js'
import type { SaveValue } from '../saves/save-file.js'
import type { Vec3Json } from '../scene-camera-3d.js'
import { rapierMagnitude, rapierNumber, vectorOf } from './hinge-params.js'
import type { RapierBody } from './rapier-module.js'

/** Signed degrees and degrees per second about the hinge, both relative to its anchor. */
export type HingeState = [angle: number, speed: number]

/** A Save may arrive before the world, the Model's hull or the other endpoint. Not an authorable prop. */
const pending = new WeakMap<RigidBody, HingeState>()

export const pendingHinge = (rigid: RigidBody): HingeState | undefined => pending.get(rigid)
export const clearPendingHinge = (rigid: RigidBody): void => { pending.delete(rigid) }

export function saveHingeState(this: RigidBody): HingeState {
  // A Save taken while a loaded angle still waits for its joint writes that angle again, not a closed door.
  return this.game.physics.world?.hingeStateOf(this.entity) ?? pending.get(this) ?? [0, 0]
}

export function restoreSavedHinge(rigid: RigidBody, value: SaveValue): void {
  if (!Array.isArray(value) || value.length !== 2) return
  const [angle, speed] = value
  // Rapier also squares angular speeds when integrating, so a merely representable scalar is not enough.
  if (!rapierNumber(angle) || Math.abs(angle) > 180 || !rapierNumber(speed) || !rapierNumber(speed ** 2)) return
  const state: HingeState = [angle, speed]
  if (rigid.game.physics.world?.restoreHinge(rigid.entity, state)) pending.delete(rigid)
  else pending.set(rigid, state)
}

type Rotation = [x: number, y: number, z: number, w: number]
/** World-space values in Rapier's units: position, unit quaternion, linear and angular velocities. */
export type BallState = [position: Vec3Json, rotation: Rotation, linear: Vec3Json, angular: Vec3Json]

const pendingBalls = new WeakMap<RigidBody, BallState>()
const tuple = ({ x, y, z }: ReturnType<RapierBody['translation']>): Vec3Json => [x, y, z]

function bodyVector(value: unknown): Vec3Json | null {
  const vector = vectorOf(value)
  return vector && rapierMagnitude(...vector) ? vector : null
}

function rotationOf(value: unknown): Rotation | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const parts: readonly unknown[] = value
  const [x, y, z, w] = parts
  if (!rapierNumber(x) || !rapierNumber(y) || !rapierNumber(z) || !rapierNumber(w)) return null
  if (Math.abs(Math.hypot(x, y, z, w) - 1) > 1e-4) return null
  return [x, y, z, w]
}

function readBallState(value: SaveValue): BallState | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const position = bodyVector(value[0])
  const rotation = rotationOf(value[1])
  const linear = bodyVector(value[2])
  const angular = bodyVector(value[3])
  return position && rotation && linear && angular ? [position, rotation, linear, angular] : null
}

export function saveBallState(this: RigidBody): BallState | undefined {
  const waiting = pendingBalls.get(this)
  if (waiting) return waiting
  const record = this.game.physics.recordOf(this.entity)
  if (record?.rigid !== this || record.kind !== 'dynamic') return undefined
  return ballStateOf(record.body)
}

export function ballStateOf(body: RapierBody): BallState {
  const { x, y, z, w } = body.rotation()
  return [tuple(body.translation()), [x, y, z, w], tuple(body.linvel()), tuple(body.angvel())]
}

export function restoreSavedBall(rigid: RigidBody, value: SaveValue): void {
  const state = readBallState(value)
  if (!state) return
  if (rigid.game.physics.world?.restoreBall(rigid.entity, state)) pendingBalls.delete(rigid)
  else pendingBalls.set(rigid, state)
}

export const pendingBall = (rigid: RigidBody): BallState | undefined => pendingBalls.get(rigid)
export const clearPendingBall = (rigid: RigidBody): void => { pendingBalls.delete(rigid) }
