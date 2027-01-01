import { Quaternion, Vector3 } from 'three/webgpu'
import type { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import { syncBodyPose, type BodyRecord } from './body-sync.js'
import { hingeConfig, rapierMagnitude, rapierNumber, resolveHingeTarget } from './hinge-params.js'
import { clearPendingHinge, pendingHinge, takePendingBall, type BallState, type HingeState } from './hinge-state.js'
import { branchesWithBalls, jointEntry, type JointEntry } from './joint-branches.js'
import type { RapierBody, RapierJoint, RapierModule, RapierRevolute, RapierWorld } from './rapier-module.js'

const RAD = Math.PI / 180
/** A spring whose sleeping leaf is farther from rest than this still has work to do. */
const RETURN_SLEEP_TOLERANCE = 0.1
const X = new Vector3(1, 0, 0)
const vec = ({ x, y, z }: { x: number; y: number; z: number }): Vector3 => new Vector3(x, y, z)
const quat = ({ x, y, z, w }: { x: number; y: number; z: number; w: number }): Quaternion => new Quaternion(x, y, z, w)
const fits = ({ x, y, z }: Vector3): boolean => [x, y, z].every(rapierNumber)

type JointConfig = Extract<ReturnType<typeof hingeConfig>, { kind: 'hinge' | 'ball' }>
type Params = Extract<JointConfig, { kind: 'hinge' }>['params']
type Pivot = JointConfig['params']['pivot']
type Pose = { rotation: ReturnType<RapierBody['rotation']>; translation: ReturnType<RapierBody['translation']> }
const WORLD_POSE: Pose = { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }
const canSwing = (leaf: BodyRecord): boolean => leaf.kind === 'dynamic' && leaf.sensor === false && leaf.rigid?.lockRotations === false

function referencePose(record: BodyRecord | null, chain: boolean): Pose {
  if (!record) return WORLD_POSE
  return chain ? record.descs.body : { translation: record.body.translation(), rotation: record.body.rotation() }
}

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

function ballPivots(leaf: Pose, target: Pose, local: Pivot) {
  const pivot = new Vector3(...local)
  const point = pivot.clone().applyQuaternion(leaf.rotation).add(leaf.translation)
  const anchor = point.clone().sub(target.translation).applyQuaternion(quat(target.rotation).invert())
  return rapierNumber(point.lengthSq()) && rapierMagnitude(anchor.x, anchor.y, anchor.z) ? { pivot, anchor } : undefined
}

const xyz = ([x, y, z]: Pivot) => ({ x, y, z })

function applyBallState(leaf: BodyRecord, [position, [x, y, z, w], linear, angular]: BallState): void {
  const { body, entity } = leaf
  body.setTranslation(xyz(position), true)
  body.setRotation({ x, y, z, w }, true)
  body.setLinvel(xyz(linear), true)
  body.setAngvel(xyz(angular), true)
  syncBodyPose(leaf)
  entity.markTeleport()
}

type BallPivots = NonNullable<ReturnType<typeof ballPivots>>
type Mount = { leaf: BodyRecord; target: BodyRecord | null; config: JointConfig }
type Mounted = { joint: RapierJoint; leaf: BodyRecord; support?: Entity; chain: boolean; hinge?: LiveHinge }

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

/** Owns scene joints and one lazy collider-less anchor for all joints tied to the world. */
export class SceneHinges {
  private readonly leaves = new Set<Entity>()
  private readonly joints = new Map<Entity, Mounted>()
  /** The first mount on a target defines the frames, even if a Rapier body is replaced. */
  private readonly frames = new WeakMap<RigidBody, { frames: Frames; target: string | undefined }>()
  private readonly pivots = new WeakMap<RigidBody, { pivots: BallPivots; support: Entity | undefined }>()
  private ground?: RapierBody
  private dirty = false

  constructor(private readonly R: RapierModule, private readonly raw: RapierWorld, private readonly records: ReadonlyMap<Entity, BodyRecord>) {}

  bodyAdded(record: BodyRecord): void {
    const { entity, rigid, body } = record
    if (rigid?.hingeEnabled === true && canSwing(record)) {
      const { kind } = hingeConfig(rigid)
      if (kind === 'hinge' || kind === 'ball') {
        this.leaves.add(entity)
        body.setEnabled(false)
      }
    }
    if (this.leaves.size > 0) this.dirty = true
  }

  bodyRemoved(entity: Entity): void {
    this.leaves.delete(entity)
    const lost = new Set([entity])
    for (const support of lost) this.unmountFrom(support, lost)
    if (this.leaves.size > 0) this.dirty = true
  }

  private unmountFrom(support: Entity, lost: Set<Entity>): void {
    for (const [entity, mounted] of this.joints) {
      if (entity !== support && mounted.support !== support) continue
      this.raw.removeImpulseJoint(mounted.joint, true)
      this.joints.delete(entity)
      if (entity === support) continue
      mounted.leaf.body.setEnabled(false)
      if (mounted.chain) lost.add(entity)
    }
  }

  prepare(entities: readonly Entity[]): boolean {
    const mounted = this.mount(entities)
    for (const { hinge } of this.joints.values()) hinge?.wakeForReturn()
    return mounted
  }

  /** Run only after body ordering, and never rebuild an existing joint to resolve an unrelated new body. */
  private mount(entities: readonly Entity[]): boolean {
    if (!this.dirty) return false
    this.dirty = false
    let mounted = false
    const entries = entities.filter(({ alive }) => alive).map(jointEntry)
    const branches = branchesWithBalls(entries)
    const waiting: Mount[] = []
    for (const entry of entries) {
      const mount = this.mountInput(entry, entries)
      if (!mount) continue
      if (branches.has(entry.entity)) waiting.push(mount)
      else if (this.mountLeaf(mount, false)) mounted = true
    }
    return this.mountBranches(waiting) || mounted
  }

  private mountInput(entry: JointEntry, entries: readonly JointEntry[]): Mount | undefined {
    if (!this.leaves.has(entry.entity) || this.joints.has(entry.entity)) return undefined
    const leaf = this.records.get(entry.entity)
    if (!leaf?.rigid) return undefined
    const config = hingeConfig(leaf.rigid)
    if (config.kind !== 'hinge' && config.kind !== 'ball') return undefined
    const target = this.targetOf(entry, entries, config.params.target)
    return target === undefined ? undefined : { leaf, target, config }
  }

  /** Pick the first ready leaf in scene order; an absent support or a cycle leaves its branch waiting. */
  private mountBranches(waiting: Mount[]): boolean {
    let mounted = false
    for (;;) {
      const next = waiting.findIndex((mount) => this.supportReady(mount.target) && this.mountLeaf(mount, true))
      if (next === -1) return mounted
      waiting.splice(next, 1)
      mounted = true
    }
  }

  private supportReady(target: BodyRecord | null): boolean {
    if (!target) return true
    return target.body.isEnabled() && (target.rigid?.hingeEnabled !== true || this.joints.has(target.entity))
  }

  private mountLeaf(mount: Mount, chain: boolean): boolean {
    return mount.config.kind === 'ball'
      ? this.mountBall(mount, mount.config.params.pivot)
      : this.mountHinge(mount, mount.config.params, chain)
  }

  private mountHinge({ leaf, target }: Mount, params: Params, chain: boolean): boolean {
    const { rigid } = leaf
    if (!rigid) return false
    const kept = this.frames.get(rigid)
    const frames = kept && kept.target === params.target
      ? kept.frames : jointFrames(referencePose(leaf, chain), referencePose(target, chain), params)
    if (!fits(frames.anchor)) return false
    leaf.body.setEnabled(true)
    const hinge = this.createHinge(target?.body ?? this.worldAnchor(), { leaf, frames, params })
    this.frames.set(rigid, { frames, target: params.target })
    this.joints.set(leaf.entity, { joint: hinge.joint, hinge, leaf, chain, support: target?.entity })
    const pending = pendingHinge(rigid)
    if (pending) {
      hinge.restore(pending)
      clearPendingHinge(rigid)
    }
    return true
  }

  private mountBall({ leaf, target }: Mount, pivot: Pivot): boolean {
    const { rigid } = leaf
    if (!rigid) return false
    const support = target?.entity
    const kept = this.pivots.get(rigid)
    // Neither a restored support nor a support that already moved changes the local attachment points.
    const pivots = kept && kept.support === support ? kept.pivots : ballPivots(leaf.descs.body, referencePose(target, true), pivot)
    if (!pivots) return false
    leaf.body.setEnabled(true)
    const desc = this.R.JointData.spherical(pivots.anchor, pivots.pivot)
    const joint = this.raw.createImpulseJoint(desc, target?.body ?? this.worldAnchor(), leaf.body, true)
    joint.setContactsEnabled(false)
    this.pivots.set(rigid, { pivots, support })
    this.joints.set(leaf.entity, { joint, leaf, chain: true, support })
    const pending = takePendingBall(rigid)
    if (pending) applyBallState(leaf, pending)
    return true
  }

  private worldAnchor(): RapierBody {
    return (this.ground ??= this.raw.createRigidBody(this.R.RigidBodyDesc.fixed()))
  }

  /** Null is the world; undefined is a named target we cannot mount. */
  private targetOf(entry: JointEntry, entries: readonly JointEntry[], target: string | undefined): BodyRecord | null | undefined {
    if (target === undefined) return null
    const match = resolveHingeTarget(entry, target, entries)
    return match.kind === 'target' ? this.records.get(match.entry.entity) : undefined
  }

  private createHinge(target: RapierBody, { leaf, frames, params }: { leaf: BodyRecord; frames: Frames; params: Params }): LiveHinge {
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
    return this.joints.get(entity)?.hinge?.state()
  }

  restore(entity: Entity, state: HingeState): boolean {
    const hinge = this.joints.get(entity)?.hinge
    if (!hinge) return false
    hinge.restore(state)
    return true
  }

  restoreBall(entity: Entity, state: BallState): boolean {
    const mounted = this.joints.get(entity)
    if (!mounted || mounted.hinge) return false
    applyBallState(mounted.leaf, state)
    return true
  }
}
