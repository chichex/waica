import { Animator } from '../components/animator.js'
import { Collider } from '../components/collider.js'
import { Model } from '../components/model.js'
import type { Ragdoll } from '../components/ragdoll.js'
import { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import type { BodyRecord } from './body-sync.js'
import { copyRagdoll, followRagdoll, mountRagdoll, poseRagdoll, restoreRagdollLocals, type ArticulatedBody } from './ragdoll-physics.js'
import type { PhysicsWorld } from './physics-world.js'

function mountedAnimator(entity: Entity): Animator | undefined {
  const animator = entity.get(Animator)
  const rig = entity.get(Model)?.handle?.root
  return rig && animator?.skeleton.root === rig ? animator : undefined
}

/** The articulated variant of the scene's bodies and their lifetime in its Rapier world. */
export class SceneRagdolls {
  readonly active = new Map<Entity, ArticulatedBody>()
  private readonly byCollider = new Map<number, BodyRecord>()

  constructor(private readonly world: PhysicsWorld) {}

  recordOfCollider(handle: number): BodyRecord | undefined {
    return this.byCollider.get(handle)
  }

  /** Every body of the world, walked without making a list of them: `walking`, then the limbs of the ragdolls. */
  *bodiesWith(walking: Iterable<BodyRecord>): Generator<BodyRecord> {
    yield* walking
    yield* this.byCollider.values()
  }

  activate(owner: Ragdoll): boolean {
    const { entity } = owner
    const walking = this.world.recordOf(entity)
    const animator = mountedAnimator(entity)
    if (!entity.alive || !entity.components.includes(owner) || !walking || !animator) return false
    if (walking.kind !== 'kinematic' || walking.platform || walking.sensor) return false
    const ragdoll = mountRagdoll(this.world, { owner, walking, animator })
    this.world.detach(entity)
    this.keep(ragdoll)
    animator.holdPoseForPhysics()
    return true
  }

  copyFrom(ragdoll: ArticulatedBody): void {
    this.keep(copyRagdoll(this.world, ragdoll))
  }

  private keep(ragdoll: ArticulatedBody): void {
    this.active.set(ragdoll.owner.entity, ragdoll)
    for (const { record } of ragdoll.limbs) this.byCollider.set(record.shape.handle, record)
  }

  /** Returns the root's last height for standing up, or null for a dead entity. */
  release(ragdoll: ArticulatedBody): number | null {
    const { entity } = ragdoll.owner
    const point = entity.alive ? followRagdoll(ragdoll) : null
    const { raw } = this.world
    this.active.delete(entity)
    for (const joint of ragdoll.joints) raw.removeImpulseJoint(joint, true)
    for (const { record } of ragdoll.limbs) {
      this.byCollider.delete(record.shape.handle)
      raw.removeRigidBody(record.body)
    }
    if (!point) return null
    restoreRagdollLocals(ragdoll)
    ragdoll.animator.resumePoseFromPhysics()
    return point.y
  }

  *unmounted(): Generator<Entity> {
    for (const [entity, { owner, animator, rig }] of this.active) {
      const mounted = entity.get(Model)?.handle?.root === rig
      const hasPoseOwners = entity.components.includes(owner) && entity.components.includes(animator)
      if (!entity.alive || !mounted || !hasPoseOwners || !entity.has(Collider) || !entity.has(RigidBody)) yield entity
    }
  }

  pose(): void {
    for (const ragdoll of this.active.values()) poseRagdoll(ragdoll)
  }

  clear(): void {
    this.active.clear()
    this.byCollider.clear()
  }
}
