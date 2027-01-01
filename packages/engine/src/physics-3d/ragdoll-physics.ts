import { Bone, Quaternion, SkinnedMesh, Vector3, type BufferGeometry, type Material, type Object3D } from 'three/webgpu'
import type { Animator } from '../components/animator.js'
import type { Ragdoll } from '../components/ragdoll.js'
import { ballPivots, mountBall, type BallPivots, type JointPose } from './ball-joint.js'
import { bodyVelocity, copyBody, mountBody, type BodyRecord } from './body-sync.js'
import { rapierMagnitude, rapierNumber } from './hinge-params.js'
import { ragdollConfig, ragdollSizeValid, resolveRagdoll, type RagdollBone, type RagdollJoint } from './ragdoll-params.js'
import type { RapierJoint, RapierModule, RapierWorld } from './rapier-module.js'

type World = { readonly R: RapierModule; readonly raw: RapierWorld }

interface LimbPose extends JointPose {
  readonly bone: Bone
  readonly pivot: Vector3
  readonly boneTurn: Quaternion
  readonly local: { readonly position: Vector3; readonly rotation: Quaternion }
  readonly depth: number
  readonly radius: number
  readonly height: number
}

interface Limb extends LimbPose {
  readonly record: BodyRecord
}

interface Tie {
  readonly parent: number
  readonly child: number
  readonly pivots: BallPivots
}

/** The active variant of a character's physics body. Its owner holds no Rapier handles. */
export interface ArticulatedBody {
  readonly owner: Ragdoll
  readonly animator: Animator
  readonly rig: Object3D
  readonly limbs: readonly Limb[]
  readonly poseOrder: readonly Limb[]
  readonly root: Limb
  readonly offset: Vector3
  readonly facing: Quaternion
  readonly ties: readonly Tie[]
  readonly joints: readonly RapierJoint[]
}

const UP = new Vector3(0, 1, 0)
const isBone = (node: Object3D): node is Bone => node instanceof Bone
const isSkinned = (node: Object3D): node is SkinnedMesh<BufferGeometry, Material | Material[]> => node instanceof SkinnedMesh

function ancestorsOf(bone: Bone, root: Object3D): Object3D[] {
  const ancestors: Object3D[] = []
  for (let node = bone.parent; node && node !== root; node = node.parent) ancestors.push(node)
  return ancestors
}

/** Mounted bones from the skins actually drawn, with ancestor chains built only for selected joints. */
function rigJoints(rig: Object3D) {
  const drawn = new Set<Bone>()
  const bound = new Set<Bone>()
  const skins = new Set<SkinnedMesh['skeleton']>()
  rig.traverse((node) => {
    if (isBone(node)) drawn.add(node)
    if (!isSkinned(node) || skins.has(node.skeleton)) return
    skins.add(node.skeleton)
    for (const bone of node.skeleton.bones) bound.add(bone)
  })
  const joints: RagdollJoint<Object3D>[] = [...drawn].filter((bone) => bound.has(bone)).map((id) => {
    const name: unknown = id.userData.name
    let chain: readonly Object3D[] | undefined
    return {
      id, name: typeof name === 'string' ? name : id.name,
      get ancestors() { return chain ??= ancestorsOf(id, rig) },
    }
  })
  return { joints, bound }
}

function pushChildren(stack: Object3D[], node: Object3D): void {
  for (let i = node.children.length - 1; i >= 0; i -= 1) {
    const child = node.children[i]
    if (child) stack.push(child)
  }
}

/** Just the next bones along this segment, through non-bone nodes in rig order. */
function segment(joint: RagdollJoint<Object3D>, bound: ReadonlySet<Bone>, pivot: Vector3): Vector3 {
  const direction = new Vector3()
  const position = new Vector3()
  const stack: Object3D[] = []
  pushChildren(stack, joint.id)
  for (let child = stack.pop(); child; child = stack.pop()) {
    // The pivot's world matrix is current. Update the path down once, not the path back up for each child.
    child.updateWorldMatrix(false, false)
    if (!isBone(child)) pushChildren(stack, child)
    else if (bound.has(child)) direction.add(position.setFromMatrixPosition(child.matrixWorld).sub(pivot).normalize())
  }
  if (direction.lengthSq() < 1e-10) {
    const parent = joint.ancestors.find(isBone)
    if (parent) direction.copy(pivot).sub(position.setFromMatrixPosition(parent.matrixWorld))
  }
  return direction.lengthSq() < 1e-10 ? UP : direction.normalize()
}

function limbPose(bone: RagdollBone & { joint: RagdollJoint<Object3D> }, bound: ReadonlySet<Bone>, scale: number): LimbPose {
  const { id, ancestors } = bone.joint
  if (!isBone(id)) throw new Error('the selected joint is not a bone')
  const radius = bone.radius * scale
  const height = bone.height * scale
  if (!ragdollSizeValid(radius, height)) throw new Error(`bone "${bone.bone}" has invalid capsule dimensions after scaling`)
  const at = id.getWorldPosition(new Vector3())
  const axis = segment(bone.joint, bound, at)
  const rotation = new Quaternion().setFromUnitVectors(UP, axis)
  const pivot = new Vector3(0, (radius - height) / 2, 0)
  const translation = at.sub(pivot.clone().applyQuaternion(rotation))
  const boneTurn = rotation.clone().invert().multiply(id.getWorldQuaternion(new Quaternion()))
  if (!rapierNumber(translation.lengthSq()) || !rapierNumber(boneTurn.lengthSq())) throw new Error(`bone "${bone.bone}" has an invalid world pose`)
  return { bone: id, translation, rotation, pivot, boneTurn, depth: ancestors.length, radius, height, local: { position: id.position.clone(), rotation: id.quaternion.clone() } }
}

function tieBetween(poses: readonly LimbPose[], pair: Omit<Tie, 'pivots'>): Tie {
  const leaf = poses[pair.child]
  const target = poses[pair.parent]
  const pivots = leaf && target && ballPivots(leaf, target, leaf.pivot.toArray())
  if (!pivots) throw new Error('a joint pivot is outside the physics range')
  return { ...pair, pivots }
}

function mountLimb(world: World, walking: BodyRecord, { pose, mass }: { pose: LimbPose; mass: number }): Limb {
  const { R, raw } = world
  const { translation: t, rotation, radius, height } = pose
  const velocity = bodyVelocity(walking)
  if (!rapierMagnitude(velocity.x, velocity.y, velocity.z)) throw new Error('the walking velocity is outside the physics range')
  const gravity = walking.rigid?.gravityScale ?? 1
  if (!rapierNumber(gravity)) throw new Error('gravityScale is outside the physics range')
  const body = R.RigidBodyDesc.dynamic().setTranslation(t.x, t.y, t.z).setRotation(rotation)
    .setGravityScale(gravity).setLinvel(velocity.x, velocity.y, velocity.z).setLinearDamping(0.15).setAngularDamping(0.8).setCcdEnabled(true)
  const { collider, entity } = walking
  const shape = R.ColliderDesc.capsule(Math.max(0, height / 2 - radius), radius)
    .setMass(mass).setFriction(walking.shape.friction()).setRestitution(walking.shape.restitution())
  const record = mountBody(raw, { parts: { entity, collider, rigid: null }, descs: { body, colliders: [shape] }, forms: ['capsule'], kind: 'dynamic', sensor: false })
  return { ...pose, record }
}

function mountTies(world: World, limbs: readonly Limb[], ties: readonly Tie[]): RapierJoint[] {
  return ties.map(({ parent, child, pivots }) => {
    const target = limbs[parent]?.record.body
    const leaf = limbs[child]?.record.body
    if (!target || !leaf) throw new Error('a joint is missing a limb')
    return mountBall(world, { target, leaf }, pivots)
  })
}

/** Validates the whole assembly before touching the world, then mounts it provisionally next to the walking body. */
export function mountRagdoll(world: World, { owner, walking, animator }: { owner: Ragdoll; walking: BodyRecord; animator: Animator }): ArticulatedBody {
  const rig = animator.skeleton.root
  if (!rig) throw new Error('Animator has no mounted rig yet')
  const config = ragdollConfig({ bones: owner.bones, preset: owner.preset, mass: walking.rigid?.mass })
  if ('problem' in config) throw new Error(config.problem)
  const { joints, bound } = rigJoints(rig)
  const selected = resolveRagdoll(config.bones, joints)
  if ('problem' in selected) throw new Error(selected.problem)
  const { entity } = walking
  const scale = Math.max(Math.abs(entity.scale.x), Math.abs(entity.scale.y), Math.abs(entity.scale.z))
  const poses = selected.bones.map((bone) => limbPose(bone, bound, scale))
  const indices = new Map(selected.bones.map(({ joint }, index) => [joint.id, index]))
  const ties = selected.bones.flatMap(({ parent }, child) => {
    const index = parent === undefined ? undefined : indices.get(parent)
    return index === undefined ? [] : [tieBetween(poses, { parent: index, child })]
  })
  const limbs: Limb[] = []
  try {
    for (const pose of poses) limbs.push(mountLimb(world, walking, { pose, mass: config.mass }))
    const root = limbs[indices.get(selected.root) ?? -1]
    if (!root) throw new Error('the ragdoll has no root')
    const mounted = mountTies(world, limbs, ties)
    const poseOrder = [...limbs].sort((a, b) => a.depth - b.depth)
    const offset = rootPoint(root).sub(entity.position)
    return { owner, animator, rig, limbs, poseOrder, root, offset, facing: entity.node.quaternion.clone(), ties, joints: mounted }
  } catch (error: unknown) {
    // Rapier removes every joint incident to a body when removing that body.
    for (const { record } of limbs) world.raw.removeRigidBody(record.body)
    throw error
  }
}

/** A late asset changes allocation order, not a limb's current pose or where its joints attach. */
export function copyRagdoll(world: World, ragdoll: ArticulatedBody): ArticulatedBody {
  const copies = new Map(ragdoll.limbs.map((limb) => {
    const source = limb.record.body
    const record = copyBody(world.raw, limb.record)
    record.body.setTranslation(source.translation(), false)
    record.body.setRotation(source.rotation(), false)
    record.body.setAngvel(source.angvel(), false)
    if (source.isSleeping()) record.body.sleep()
    return [limb, { ...limb, record }]
  }))
  const copy = (limb: Limb): Limb => {
    const found = copies.get(limb)
    if (!found) throw new Error('ragdoll pose references an unknown limb')
    return found
  }
  const limbs = ragdoll.limbs.map(copy)
  return { ...ragdoll, limbs, root: copy(ragdoll.root), poseOrder: ragdoll.poseOrder.map(copy), joints: mountTies(world, limbs, ragdoll.ties) }
}

function worldPoint(limb: Limb, into: Vector3): Vector3 {
  const { body } = limb.record
  return into.copy(limb.pivot).applyQuaternion(body.rotation()).add(body.translation())
}

function rootPoint(limb: Limb): Vector3 {
  return worldPoint(limb, new Vector3())
}

/** Put the entity (and hence its whole rig) in place *before* solving any bone locals. */
export function followRagdoll(ragdoll: ArticulatedBody): Vector3 {
  const point = rootPoint(ragdoll.root)
  const { entity } = ragdoll.owner
  entity.position.copy(point).sub(ragdoll.offset)
  entity.node.quaternion.copy(ragdoll.facing)
  return point
}

export function poseRagdoll(ragdoll: ArticulatedBody): void {
  followRagdoll(ragdoll)
  const parentTurn = new Quaternion()
  for (const limb of ragdoll.poseOrder) {
    const { bone, record, boneTurn } = limb
    if (!bone.parent) continue
    bone.parent.worldToLocal(worldPoint(limb, bone.position))
    const q = record.body.rotation()
    bone.parent.getWorldQuaternion(parentTurn).invert()
    bone.quaternion.set(q.x, q.y, q.z, q.w).premultiply(parentTurn).multiply(boneTurn)
  }
}

export function restoreRagdollLocals(ragdoll: ArticulatedBody): void {
  for (const { bone, local } of ragdoll.limbs) {
    bone.position.copy(local.position)
    bone.quaternion.copy(local.rotation)
  }
}
