import type { RigidBody } from '../components/rigid-body.js'
import type { SaveValue } from '../saves/save-file.js'
import { rapierNumber } from './hinge-params.js'

/** Signed degrees and degrees per second about the hinge, both relative to its anchor. */
export type HingeState = [angle: number, speed: number]

/** A Save may arrive before the world, the Model's hull or the other endpoint. Not an authorable prop. */
const pending = new WeakMap<RigidBody, HingeState>()

export const pendingHinge = (rigid: RigidBody): HingeState | undefined => pending.get(rigid)
export const clearPendingHinge = (rigid: RigidBody): void => { pending.delete(rigid) }

export function saveHingeState(this: RigidBody): HingeState | undefined {
  return this.game.physics.world?.hingeStateOf(this.entity) ?? pendingHinge(this)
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
