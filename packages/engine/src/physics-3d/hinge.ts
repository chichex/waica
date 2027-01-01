import { Quaternion, Vector3 } from 'three/webgpu'
import type { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import { prefabInstanceRoot } from '../prefab-children.js'
import { syncBodyPose, type BodyRecord } from './body-sync.js'
import { hingeConfig, rapierNumber, resolveHingeTarget } from './hinge-params.js'
import { clearPendingHinge, pendingHinge, type HingeState } from './hinge-state.js'
import type { RapierBody, RapierModule, RapierRevolute, RapierWorld } from './rapier-module.js'

const RAD = Math.PI / 180
/** A spring whose sleeping leaf is farther from rest than this still has work to do. */
const RETURN_SLEEP_TOLERANCE = 0.1
const X = new Vector3(1, 0, 0)
const vec = ({ x, y, z }: { x: number; y: number; z: number }): Vector3 => new Vector3(x, y, z)
const quat = ({ x, y, z, w }: { x: number; y: number; z: number; w: number }): Quaternion => new Quaternion(x, y, z, w)
const fits = ({ x, y, z }: Vector3): boolean => [x, y, z].every(rapierNumber)

type Params = Extract<ReturnType<typeof hingeConfig>, { kind: 'hinge' }>['params']
type Pose = { rotation: ReturnType<RapierBody['rotation']>; translation: ReturnType<RapierBody['translation']> }
const WORLD_POSE: Pose = { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }
const scopedEntity = (entity: Entity) => ({ entity, name: entity.name, scope: prefabInstanceRoot(entity) ?? entity })
const canSwing = (leaf: BodyRecord): boolean => leaf.kind === 'dynamic' && leaf.sensor === false && leaf.rigid?.lockRotations === false

const poseOf = (body: RapierBody): Pose => ({ translation: body.translation(), rotation: body.rotation() })

/** Define the hinge's shared origin and zero angle from a pair of reference poses. */
function jointFrames({ translation, rotation }: Pose, target: Pose, params: Params) {
  const pivot = new Vector3(...params.pivot)
  const frame = new Quaternion().setFromUnitVectors(X, new Vector3(...params.axis))
  const inverse = quat(target.rotation).invert()
  const at = pivot.clone().applyQuaternion(rotation).add(translation)
  const anchor = at.sub(target.translation).applyQuaternion(inverse)
  const basis = inverse.multiply(quat(rotation)).multiply(frame).normalize()
  return { pivot, frame, anchor, basis }
}

type Frames = ReturnType<typeof jointFrames>

/** The body with the leaf goes second: its right-handed turn relative to the anchor is positive. */
class LiveHinge {
  private readonly frames: Frames
  private readonly restAngle?: number

  constructor(readonly joint: RapierRevolute, readonly leaf: BodyRecord, { frames, restAngle }: { frames: Frames; restAngle?: number }) {
    this.frames = frames
    this.restAngle = restAngle
  }

  /** Rapier can put a slow spring to sleep several degrees short, or while a character blocks it. */
  wakeForReturn(): void {
    if (this.restAngle === undefined || !this.leaf.body.isSleeping()) return
    const distance = Math.abs(this.state()[0] - this.restAngle)
    if (Math.min(distance, 360 - distance) > RETURN_SLEEP_TOLERANCE) this.leaf.body.wakeUp()
  }

  private anchorFrame(): Quaternion {
    return quat(this.joint.body1().rotation()).multiply(this.frames.basis)
  }

  state(): HingeState {
    const base = this.anchorFrame()
    const axis = X.clone().applyQuaternion(base)
    const twist = base.invert().multiply(quat(this.leaf.body.rotation())).multiply(this.frames.frame)
    // Keep only the twist about X and choose the quaternion with nonnegative w (the signed principal angle).
    const sign = twist.w < 0 ? -1 : 1
    const angle = 2 * Math.atan2(sign * twist.x, sign * twist.w)
    const spin = vec(this.leaf.body.angvel()).sub(this.joint.body1().angvel()).dot(axis)
    return [angle / RAD, spin / RAD]
  }

  restore([angle, speed]: HingeState): void {
    const { leaf, frames } = this
    const target = this.joint.body1()
    const base = this.anchorFrame()
    const at = frames.anchor.clone().applyQuaternion(target.rotation()).add(target.translation())
    const twist = new Quaternion().setFromAxisAngle(X, angle * RAD)
    const rotation = base.clone().multiply(twist).multiply(frames.frame.clone().invert()).normalize()
    const origin = at.clone().sub(frames.pivot.clone().applyQuaternion(rotation))
    const spin = X.clone().applyQuaternion(base).multiplyScalar(speed * RAD).add(target.angvel())
    const comFromPivot = vec(leaf.body.localCom()).sub(frames.pivot).applyQuaternion(rotation)
    const travel = new Vector3().crossVectors(spin, comFromPivot).add(target.velocityAtPoint(at))
    if (!fits(origin) || !rapierNumber(spin.lengthSq()) || !rapierNumber(travel.lengthSq())) return
    leaf.body.setRotation(rotation, true)
    leaf.body.setTranslation(origin, true)
    leaf.body.setAngvel(spin, true)
    leaf.body.setLinvel(travel, true)
    syncBodyPose(leaf)
    leaf.entity.markTeleport()
  }
}

/** Owns only impulse joints, and one lazy collider-less anchor for all of this world's unnamed hinges. */
export class SceneHinges {
  private readonly leaves = new Set<Entity>()
  private readonly joints = new Map<Entity, LiveHinge>()
  /** The first mount on a target defines zero for this leaf, even if a Rapier body is replaced. */
  private readonly frames = new WeakMap<RigidBody, { frames: Frames; target: string | undefined }>()
  private ground?: RapierBody
  private dirty = false

  constructor(private readonly R: RapierModule, private readonly raw: RapierWorld, private readonly records: ReadonlyMap<Entity, BodyRecord>) {}

  bodyAdded(record: BodyRecord): void {
    const { entity, rigid, body } = record
    if (rigid?.hingeEnabled === true && canSwing(record) && hingeConfig(rigid).kind === 'hinge') {
      this.leaves.add(entity)
      body.setEnabled(false)
    }
    if (this.leaves.size > 0) this.dirty = true
  }

  bodyRemoved(entity: Entity): void {
    this.leaves.delete(entity)
    const body = this.records.get(entity)?.body
    for (const [leaf, hinge] of this.joints) {
      if (leaf !== entity && hinge.joint.body1().handle !== body?.handle) continue
      this.raw.removeImpulseJoint(hinge.joint, true)
      this.joints.delete(leaf)
      if (leaf !== entity) hinge.leaf.body.setEnabled(false)
    }
    if (this.leaves.size > 0) this.dirty = true
  }

  prepare(entities: readonly Entity[]): boolean {
    const mounted = this.mount(entities)
    for (const hinge of this.joints.values()) hinge.wakeForReturn()
    return mounted
  }

  /** Run only after body ordering, and never rebuild an existing joint to resolve an unrelated new body. */
  private mount(entities: readonly Entity[]): boolean {
    if (!this.dirty) return false
    this.dirty = false
    let mounted = false
    const entries = entities.filter(({ alive }) => alive).map(scopedEntity)
    for (const entry of entries) {
      const { entity } = entry
      if (!this.leaves.has(entity) || this.joints.has(entity)) continue
      const leaf = this.records.get(entity)
      if (leaf && this.mountLeaf(leaf, entry, entries)) mounted = true
    }
    return mounted
  }

  private mountLeaf(leaf: BodyRecord, entry: ReturnType<typeof scopedEntity>, entries: ReturnType<typeof scopedEntity>[]): boolean {
    const { rigid } = leaf
    if (!rigid) return false
    const config = hingeConfig(rigid)
    if (config.kind !== 'hinge') return false
    const { params } = config
    const target = this.targetOf(entry, entries, params.target)
    if (target === undefined) return false
    const targetPose = target ? poseOf(target.body) : WORLD_POSE
    const frames = this.framesOf(rigid, leaf, targetPose, params)
    if (!fits(frames.anchor)) return false
    leaf.body.setEnabled(true)
    const hinge = this.createJoint(target?.body ?? this.worldAnchor(), { leaf, frames, params })
    this.frames.set(rigid, { frames, target: params.target })
    this.joints.set(leaf.entity, hinge)
    const pending = pendingHinge(rigid)
    if (pending) {
      hinge.restore(pending)
      clearPendingHinge(rigid)
    }
    return true
  }

  /** Frames are local to the anchor: the ones measured on another target mean nothing on this one. */
  private framesOf(rigid: RigidBody, leaf: BodyRecord, targetPose: Pose, params: Params): Frames {
    const kept = this.frames.get(rigid)
    return kept && kept.target === params.target ? kept.frames : jointFrames(poseOf(leaf.body), targetPose, params)
  }

  private worldAnchor(): RapierBody {
    return (this.ground ??= this.raw.createRigidBody(this.R.RigidBodyDesc.fixed()))
  }

  /** Null is the world; undefined is a named target we cannot mount. */
  private targetOf(entry: ReturnType<typeof scopedEntity>, entries: ReturnType<typeof scopedEntity>[], target: string | undefined): BodyRecord | null | undefined {
    if (target === undefined) return null
    const match = resolveHingeTarget(entry, target, entries)
    return match.kind === 'target' ? this.records.get(match.entry.entity) : undefined
  }

  private createJoint(target: RapierBody, { leaf, frames, params }: { leaf: BodyRecord; frames: Frames; params: Params }): LiveHinge {
    const { anchor, basis, pivot, frame } = frames
    const desc = this.R.JointData.revoluteWithAxes(anchor, pivot, X.clone().applyQuaternion(basis), X.clone().applyQuaternion(frame))
    const joint = this.raw.createImpulseJoint(desc, target, leaf.body, true)
    if (!(joint instanceof this.R.RevoluteImpulseJoint)) throw new Error('Rapier did not create a revolute joint')
    // Local axes alone don't define the reference angle on differently rotated bodies.
    joint.setLocalFrame1(anchor, basis)
    joint.setLocalFrame2(pivot, frame)
    joint.setContactsEnabled(false)
    if (params.limits) joint.setLimits(params.limits[0] * RAD, params.limits[1] * RAD)
    const returning = params.returning
    if (returning) joint.configureMotorPosition(returning.angle * RAD, returning.stiffness, returning.damping)
    const restAngle = returning && returning.stiffness > 0 ? returning.angle : undefined
    return new LiveHinge(joint, leaf, { frames, restAngle })
  }

  stateOf(entity: Entity): HingeState | undefined {
    return this.joints.get(entity)?.state()
  }

  restore(entity: Entity, state: HingeState): boolean {
    const hinge = this.joints.get(entity)
    if (!hinge) return false
    hinge.restore(state)
    return true
  }
}
