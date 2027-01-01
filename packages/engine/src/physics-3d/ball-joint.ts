import { Quaternion, Vector3 } from 'three/webgpu'
import type { Vec3Json } from '../scene-camera-3d.js'
import { syncBodyPose, type BodyRecord } from './body-sync.js'
import { rapierNumber } from './hinge-params.js'
import { ballStateOf, type BallState } from './hinge-state.js'
import type { RapierBody, RapierModule, RapierWorld } from './rapier-module.js'

export type JointPose = { rotation: ReturnType<RapierBody['rotation']>; translation: ReturnType<RapierBody['translation']> }
export const WORLD_POSE: JointPose = { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }

/** @internal The local attachment points the runtime and project validator derive from assembly poses. */
export function ballPivots(leaf: JointPose, target: JointPose, local: Vec3Json) {
  const pivot = new Vector3(...local)
  const point = pivot.clone().applyQuaternion(leaf.rotation).add(leaf.translation)
  const { x, y, z, w } = target.rotation
  const anchor = point.clone().sub(target.translation).applyQuaternion(new Quaternion(x, y, z, w).invert())
  return rapierNumber(point.lengthSq()) && rapierNumber(anchor.lengthSq()) ? { pivot, anchor } : undefined
}

export type BallPivots = NonNullable<ReturnType<typeof ballPivots>>

/** Creates a spherical joint without contacts between the two linked bodies. */
export function mountBall({ R, raw }: { R: RapierModule; raw: RapierWorld }, { leaf, target }: { leaf: RapierBody; target: RapierBody }, pivots: BallPivots) {
  const joint = raw.createImpulseJoint(R.JointData.spherical(pivots.anchor, pivots.pivot), target, leaf, true)
  joint.setContactsEnabled(false)
  return joint
}

/** Seat a late leaf at its support's current pivot. Null refuses the mount; undefined leaves the body as it is. */
export function ballStateAtMount(
  { leaf, target, pivots }: { leaf: RapierBody; target: RapierBody | undefined; pivots: BallPivots },
  saved: BallState | undefined,
  late: boolean,
): BallState | undefined | null {
  if (!late || !target) return saved
  const [, rotation, linear, angular] = saved ?? ballStateOf(leaf)
  const anchor = pivots.anchor.clone().applyQuaternion(target.rotation()).add(target.translation())
  const origin = anchor.clone().sub(pivots.pivot.clone().applyQuaternion(new Quaternion(...rotation).normalize()))
  if (!rapierNumber(anchor.lengthSq()) || !rapierNumber(origin.lengthSq())) return null
  return [origin.toArray(), rotation, linear, angular]
}

const xyz = ([x, y, z]: Vec3Json) => ({ x, y, z })

export function applyBallState(leaf: BodyRecord, [position, [x, y, z, w], linear, angular]: BallState): void {
  const { body, entity } = leaf
  body.setTranslation(xyz(position), true)
  body.setRotation({ x, y, z, w }, true)
  body.setLinvel(xyz(linear), true)
  body.setAngvel(xyz(angular), true)
  syncBodyPose(leaf)
  entity.markTeleport()
}
