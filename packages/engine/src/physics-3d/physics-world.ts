import { Collider, MODEL_COLLIDER_SHAPES } from '../components/collider.js'
import type { Ragdoll } from '../components/ragdoll.js'
import { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import { SIMULATION_STEP } from '../fixed-step.js'
import type { Vec3Json } from '../scene-camera-3d.js'
import { colliderProblem, copyBody, createBody, rigidBodyProblem, syncBodyPose, type BodyParts, type BodyRecord } from './body-sync.js'
import { CharacterMotion } from './character-controller.js'
import { SceneHinges } from './hinge.js'
import type { BallState, HingeState } from './hinge-state.js'
import { modelShapeSource, type ModelShapeGap } from './model-shape.js'
import { NavigationLevel, NavigationTerrain, type LevelShape } from './navigation-terrain.js'
import { fixedSupport, FollowingBodies, standingShape } from './navigation-support.js'
import { PassingBodies } from './passes-through.js'
import { platformMotionOf, preparePlatformMoves } from './platform-move.js'
import type { ArticulatedBody } from './ragdoll-physics.js'
import { SceneRagdolls } from './scene-ragdolls.js'
import { refreshWorldQueries } from './query-refresh.js'
import type { RapierCollider, RapierModule, RapierWorld } from './rapier-module.js'

const noBody = (entity: Entity, reason: string): string => `Collider on "${entity.name}" creates no body: ${reason}.`

/**
 * One Rapier world and the bodies of the live 3D scene (ADR 0028): created
 * with the scene, stepped once per Simulation Step, freed with the scene. It
 * owns every Rapier handle; components only hold plain params and ask the
 * Game's `physics` for velocity, impulses and the like by entity.
 */
export class PhysicsWorld {
  /** The Rapier world itself, for the modules that query it; nothing outside `physics-3d/` and its tests should touch it. */
  readonly raw: RapierWorld
  private readonly records = new Map<Entity, BodyRecord>()
  private readonly ragdolls = new SceneRagdolls(this)
  private readonly byCollider = new Map<number, { record: BodyRecord; index: number }>()
  /** Entities with a RigidBody and, so far, no Collider: warned about at the first step if it stays so. */
  private readonly orphans = new Set<Entity>()
  /** Entities whose Collider takes its Model's shape and has no body, and why: until their file arrives, or for good. */
  private readonly gaps = new Map<Entity, ModelShapeGap>()
  /** The last warning each entity got, so the same problem seen from both of its components is said once. */
  private warned = new WeakMap<Entity, string>()
  private stepped = false
  /** Some body was built when its file arrived, after its entity was spawned. */
  private late = false
  private sensors = 0
  private readonly platforms = new Set<BodyRecord>()
  /** The pose each child's fixed body was last put at, so one whose entity stood still is left alone. */
  private readonly following = new FollowingBodies()
  /** Bodies came or went since Rapier last updated the structure its queries read. */
  private queriesStale = false
  /** @internal Which solids each body goes through (ADR 0097), for the queries and the dispatch that leave them out. */
  readonly passing: PassingBodies
  private readonly characters: CharacterMotion
  private readonly hinges: SceneHinges
  private level = new NavigationLevel()

  constructor(
    /** The Rapier module the world was made with, for the shapes and rays its queries build. */
    readonly R: RapierModule,
    gravity: Vec3Json,
  ) {
    this.raw = new R.World({ x: gravity[0], y: gravity[1], z: gravity[2] })
    this.raw.timestep = SIMULATION_STEP
    // Rapier 0.21 aborts in the step after a body is removed when no step of real time came
    // before the first step of zero seconds (`refreshQueries`). The world is still empty here.
    this.raw.step()
    this.passing = new PassingBodies(R, (handle) => this.recordOfCollider(handle), () => this.ragdolls.bodiesWith(this.records.values()))
    this.characters = new CharacterMotion(R, this.raw, this.passing)
    this.hinges = new SceneHinges(R, this.raw, this.records)
  }

  /** Whether any body has a sensor Collider, so the sensor dispatch can be skipped when none does. */
  get hasSensors(): boolean {
    return this.sensors > 0
  }

  get gravity(): Vec3Json {
    const { x, y, z } = this.raw.gravity
    return [x, y, z]
  }

  set gravity(value: Vec3Json) {
    this.raw.gravity = { x: value[0], y: value[1], z: value[2] }
  }

  /**
   * Whether bodies came in the order their files did and no step has been
   * taken yet: files arrive in any order, and Rapier's results depend on the
   * order its bodies were created in (ADR 0070).
   */
  get shuffled(): boolean {
    return this.late && !this.stepped
  }

  /** Why the entity's Collider, which takes its Model's shape, has no body; undefined for any other entity. */
  gapOf(entity: Entity): ModelShapeGap | undefined {
    return this.gaps.get(entity)
  }

  /** The record of an entity's body, if it has one. */
  recordOf(entity: Entity): BodyRecord | undefined {
    return this.records.get(entity)
  }

  /** The record that owns a Rapier collider handle. */
  recordOfCollider(handle: number): BodyRecord | undefined {
    return this.byCollider.get(handle)?.record ?? this.ragdolls.recordOfCollider(handle)
  }

  ragdollOf(entity: Entity): ArticulatedBody | undefined {
    return this.ragdolls.active.get(entity)
  }

  /** Every body of the entity: the walking body or its replacement capsules. */
  partsOf(entity: Entity): readonly BodyRecord[] {
    const record = this.records.get(entity)
    return record ? [record] : this.ragdollOf(entity)?.limbs.map(({ record: limb }) => limb) ?? []
  }

  /** The bodies of the given entities, in entity and then limb list order. */
  bodiesOf(entities: readonly Entity[]): BodyRecord[] {
    return entities.flatMap((entity) => this.partsOf(entity))
  }

  goLimp(owner: Ragdoll): boolean {
    try {
      if (!this.ragdolls.activate(owner)) return false
      // Canonicalize even with all assets cached: activation replaced an earlier body.
      this.late = this.queriesStale = true
      return true
    } catch (error: unknown) {
      const why = error instanceof Error ? error.message : String(error)
      this.warnOnce(owner.entity, `Ragdoll on "${owner.entity.name}" was refused: ${why}.`)
      return false
    }
  }

  recoverRagdoll(entity: Entity): boolean {
    const ragdoll = this.ragdollOf(entity)
    if (!ragdoll) return false
    const rootY = this.releaseRagdoll(ragdoll)
    if (rootY === null || !entity.has(Collider) || !entity.has(RigidBody)) return true
    this.attach(entity)
    const walking = this.records.get(entity)
    if (walking?.kind === 'kinematic' && !walking.platform) {
      this.refreshQueries()
      this.characters.standBelow(walking, rootY)
      this.queriesStale = true
    }
    entity.markTeleport()
    return true
  }

  private releaseRagdoll(ragdoll: ArticulatedBody): number | null {
    this.queriesStale = true
    return this.ragdolls.release(ragdoll)
  }

  /** An unnamed Save keeps the scene alive, but not its temporary ragdolls. */
  recoverRagdolls(): void {
    for (const entity of this.ragdolls.active.keys()) this.recoverRagdoll(entity)
  }

  /**
   * Builds (or rebuilds) the entity's body from its Collider, RigidBody and
   * registered platform motion. Each component's `onReady` can supply the
   * last piece and replace an earlier body. A Collider that
   * takes its Model's shape gets its body here when the file is already
   * loaded, and from `modelChanged` when it is not.
   */
  attach(entity: Entity): void {
    if (!entity.alive || this.ragdollOf(entity)) return
    const collider = entity.get(Collider)
    const platform = platformMotionOf(entity) !== undefined && collider?.sensor === false
    const rigid = platform ? null : entity.get(RigidBody) ?? null
    if (!collider) {
      if (rigid) this.orphans.add(entity)
      return
    }
    this.detach(entity)
    this.buildCollider({ entity, collider, rigid, platform })
  }

  private buildCollider(parts: Omit<BodyParts, 'geometry'>): void {
    const { entity, collider, rigid, platform } = parts
    const problem = colliderProblem(collider)
    const bodyProblem = problem === null && rigid ? rigidBodyProblem(rigid) : null
    if (problem !== null) return this.warnOnce(entity, noBody(entity, problem))
    if (bodyProblem !== null) return this.warnOnce(entity, `RigidBody on "${entity.name}" creates no body: ${bodyProblem}.`)
    if (platform && collider.shape === 'mesh') return this.warnOnce(entity, noBody(entity, 'a MovingPlatform needs a convex Collider, not a mesh'))
    if (MODEL_COLLIDER_SHAPES.includes(collider.shape)) this.buildFromModel(parts)
    else this.keep(createBody(this.R, this.raw, { ...parts, geometry: null }))
  }

  /** The entity's Model is ready, draws something else or settled its file: its Collider may have the shape it was missing. */
  modelChanged(entity: Entity): void {
    const gap = this.gaps.get(entity)
    if (!gap) return
    this.attach(entity)
    if (gap.state === 'loading' && this.records.has(entity)) this.late = true
  }

  /**
   * This world before its first step, with its bodies created in the order of
   * `entities`: each one as it was built, not as its entity is now, so a
   * script that has moved it since changes no more than it does in a scene
   * whose files were all in the cache. Frees this one.
   */
  inOrderOf(entities: readonly Entity[]): PhysicsWorld {
    const world = new PhysicsWorld(this.R, this.gravity)
    world.warned = this.warned
    world.level = this.level
    for (const entity of entities) {
      const ragdoll = this.ragdollOf(entity)
      const record = this.records.get(entity)
      if (ragdoll) {
        world.ragdolls.copyFrom(ragdoll)
        world.queriesStale = true
      }
      else if (record) world.keep(copyBody(world.raw, record))
    }
    for (const [entity, gap] of this.gaps) world.gaps.set(entity, gap)
    for (const entity of this.orphans) world.orphans.add(entity)
    this.free()
    return world
  }

  private keep(record: BodyRecord): void {
    this.records.set(record.entity, record)
    this.queriesStale = true
    record.shapes.forEach(({ handle }, index) => this.byCollider.set(handle, { record, index }))
    if (record.sensor) this.sensors += 1
    if (record.platform) this.platforms.add(record)
    this.hinges.bodyAdded(record)
  }

  /** Builds a body from the triangles of the Model beside its Collider, or keeps why it cannot. */
  private buildFromModel(parts: Omit<BodyParts, 'geometry'>): void {
    const { entity, collider } = parts
    const source = modelShapeSource(collider)
    if (source.state !== 'ready') return this.leaveOut(entity, source)
    try {
      this.keep(createBody(this.R, this.raw, { ...parts, geometry: source.geometry, translationOnly: source.translationOnly }))
    } catch (error: unknown) {
      const why = error instanceof Error ? error.message : String(error)
      this.leaveOut(entity, { state: 'refused', reason: `Rapier cannot make a ${collider.shape} of the file of its Model: ${why}` })
    }
  }

  private leaveOut(entity: Entity, gap: ModelShapeGap): void {
    this.gaps.set(entity, gap)
    if (gap.state === 'refused') this.warnOnce(entity, noBody(entity, gap.reason))
  }

  /** Removes the entity's body and its colliders; a no-op for an entity without one. */
  detach(entity: Entity): void {
    const ragdoll = this.ragdollOf(entity)
    if (ragdoll) this.releaseRagdoll(ragdoll)
    this.orphans.delete(entity)
    this.gaps.delete(entity)
    const record = this.records.get(entity)
    if (!record) return
    this.hinges.bodyRemoved(entity)
    this.records.delete(entity)
    for (const { handle } of record.shapes) this.byCollider.delete(handle)
    if (record.sensor) this.sensors -= 1
    if (this.platforms.delete(record) && this.platforms.size === 0) this.characters.setPlatforms([])
    this.raw.removeRigidBody(record.body)
    this.queriesStale = true
  }

  /**
   * One Simulation Step of physics: prepare platforms and character walks,
   * step Rapier, then write moving bodies' poses back to their entities.
   */
  step(entities: readonly Entity[]): void {
    this.stepped = true
    this.prepareBodies(entities)
    this.passing.review()
    const platforms = this.platforms.size > 0 ? this.preparePlatforms() : null
    for (const record of this.records.values()) {
      if (record.kind !== 'kinematic' || record.platform) continue
      this.refreshQueries(false)
      this.characters.move(record)
    }
    platforms?.beforeStep()
    this.passing.step(this.raw)
    platforms?.afterStep()
    this.queriesStale = false
    for (const record of this.records.values()) syncBodyPose(record)
    this.ragdolls.pose()
  }

  private prepareBodies(entities: readonly Entity[]): void {
    for (const entity of this.ragdolls.unmounted()) this.recoverRagdoll(entity)
    for (const { entity } of this.platforms) {
      if (!platformMotionOf(entity)) this.attach(entity)
    }
    this.warnOrphans()
    if (this.following.follow(this.records.values())) this.queriesStale = true
    if (this.hinges.prepare(entities)) this.queriesStale = true
    this.characters.follow(this.records.values())
  }

  hingeStateOf(entity: Entity): HingeState | undefined {
    return this.hinges.stateOf(entity)
  }

  restoreHinge(entity: Entity, state: HingeState): boolean {
    if (!this.hinges.restore(entity, state)) return false
    this.queriesStale = true
    return true
  }

  restoreBall(entity: Entity, state: BallState): boolean {
    if (!this.hinges.restoreBall(entity, state)) return false
    this.queriesStale = true
    return true
  }

  private preparePlatforms() {
    this.refreshQueries(false)
    const moves = preparePlatformMoves(this.raw, [...this.ragdolls.bodiesWith(this.records.values())])
    if (moves) this.queriesStale = true
    this.characters.setPlatforms([...this.platforms].flatMap(({ shapes }) => shapes.filter((shape) => shape.isEnabled())))
    return moves
  }

  /** @internal A bounded terrain query for one 3D Navigation Grid. */
  navigationTerrain(): NavigationTerrain {
    return new NavigationTerrain(this)
  }

  /** @internal A fixed support, including level geometry grouped under static nodes. */
  fixedNavigationSupport(handle: number): boolean {
    return fixedSupport(this.byCollider.get(handle), this.records, this.following.moved)
  }

  /** @internal The support the last character move actually stood on, not a nearby floor node. */
  navigationSupportOf(entity: Entity): number | undefined {
    return standingShape(this.records.get(entity), entity)
  }

  /** @internal Read support at a planned position without moving the character. */
  navigationFooting(record: BodyRecord, at: { x: number; y: number; z: number }) {
    return this.characters.navigationFooting(record, at)
  }

  /** @internal Bounds of a solid fixed shape found by the terrain broad phase. */
  navigationShape(collider: RapierCollider): LevelShape | undefined {
    const entry = this.byCollider.get(collider.handle)
    return entry && this.level.shape(this.R, collider, entry)
  }

  /** Identity of the current solid level as sampled by the 3D Navigation Grid. Never moves colliders. */
  navigationLevel(): object {
    // The next cast must see changes such as a Rapier shape being disabled.
    if (this.level.update(this.records.values())) this.queriesStale = true
    return this.level.revision
  }

  /**
   * Makes ray casts, shape queries and the character controller see the bodies
   * created or removed since the last step (`refreshWorldQueries`). `step`
   * has reviewed which bodies go through which already, so it asks for none.
   */
  refreshQueries(review = true): void {
    if (!this.queriesStale) return
    this.queriesStale = false
    if (review) this.passing.review()
    refreshWorldQueries(this.raw, () => this.passing.step(this.raw))
  }

  /** Frees the Rapier world and forgets every body. The entities are destroyed (and detached) before this. */
  free(): void {
    this.ragdolls.clear()
    this.records.clear()
    this.byCollider.clear()
    this.orphans.clear()
    this.gaps.clear()
    this.sensors = 0
    this.platforms.clear()
    this.characters.free()
    this.passing.free()
    this.raw.free()
  }

  /** Says what is still missing beside a component when a step begins: a Collider beside a RigidBody, a Model beside a Collider that takes its shape. */
  private warnOrphans(): void {
    for (const [entity, { state, reason }] of this.gaps) if (state === 'unpaired') this.warnOnce(entity, noBody(entity, reason))
    for (const entity of this.orphans) {
      this.orphans.delete(entity)
      if (!entity.alive || entity.has(Collider)) continue
      this.warnOnce(entity, `RigidBody on "${entity.name}" needs a Collider on the same entity; no body was created.`)
    }
  }

  private warnOnce(entity: Entity, message: string): void {
    if (this.warned.get(entity) === message) return
    this.warned.set(entity, message)
    console.warn(`[waica] ${message}`)
  }
}
