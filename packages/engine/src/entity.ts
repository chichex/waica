import * as THREE from 'three/webgpu'
import type { Component, ComponentClass } from './component.js'
import { Model } from './components/model.js'
import { ShadowLight } from './components/shadow-light.js'
import {
  attachEntity,
  boneOf,
  childrenOf,
  localOf,
  parentOf,
  releaseEntity,
  type EntityAttachOptions,
  type LocalTransform,
} from './entity-hierarchy.js'
import type { Game } from './game.js'
import { heightmapModelProps } from './model-heightmap.js'
import { StepMotion } from './step-motion.js'

export type { EntityAttachOptions, LocalTransform } from './entity-hierarchy.js'

/**
 * A live scene node: a transform (three Group) + components.
 * Created with `game.spawn(name)`. It may hang from another entity (ADR
 * 0050): its `position`, rotation and scale stay its world ones, resolved
 * from its parent's and its `local` transform.
 */
export class Entity {
  readonly node = new THREE.Group()
  readonly components: Component[] = []
  /** @internal What it moved in the last Simulation Step, in the frame it hangs in; read by a frame drawn between two steps. */
  readonly stepMotion = new StepMotion()
  private logicalPosition: THREE.Vector3 | null = null
  private destroyed = false

  get alive(): boolean {
    return !this.destroyed
  }

  constructor(
    readonly game: Game,
    readonly name: string,
  ) {}

  get position(): THREE.Vector3 {
    return this.logicalPosition ?? this.node.position
  }

  /** Keeps identity scenes zero-copy while projected scenes own a logical transform. */
  setProjected(projected: boolean): void {
    const logical = this.logicalPosition
    if (projected === (logical !== null)) return
    if (logical === null) this.logicalPosition = this.node.position.clone()
    else {
      this.node.position.copy(logical)
      this.logicalPosition = null
    }
    // `position` is another object now, and a Solid here mirrors another way (ADR 0065).
    this.game.solidIndex?.changed(this)
  }

  get scale(): THREE.Vector3 {
    return this.node.scale
  }

  /** The entity this one hangs from, or null for a root (ADR 0050). */
  get parent(): Entity | null {
    return parentOf(this)
  }

  /** The entities hanging from this one, in the order they were attached. */
  get children(): readonly Entity[] {
    return childrenOf(this)
  }

  /** The bone of the parent's Model this one hangs from, or null. */
  get bone(): string | null {
    return boneOf(this)
  }

  /**
   * A child's position, rotation and scale in its parent's frame, the ones a
   * scene declares for it; null for a root. Writing it, or the world
   * `position`, moves the child; the engine places it again after the step's
   * component updates, after its physics and before each frame is drawn.
   */
  get local(): LocalTransform | null {
    return localOf(this)
  }

  /**
   * Hangs this entity from `parent`, or from a bone of its Model, and places
   * it at once; by default it stays where it is. `null` makes it a root
   * again. Returns false, and warns, when it cannot: either one destroyed,
   * another Game's, or `parent` hanging from this one.
   */
  attach(parent: Entity | null, options?: EntityAttachOptions): boolean {
    return attachEntity(this, parent, options)
  }

  /** Makes this entity a root again, where it is. */
  detach(): void {
    attachEntity(this, null)
  }

  /**
   * Says that the entity goes to another place at once, instead of moving
   * there: with `GameOptions.interpolate`, it, what hangs from it and the
   * camera that follows it are drawn at the new place on the next frame,
   * never in between. It moves nothing: call it right next to the write to
   * `position` or to the rotation, before or after it. A call that comes
   * later in the step, once the camera has followed the entity, cuts the
   * entity and not the camera. A spawn, a scene load, a respawn and a
   * restored Save need no call.
   */
  markTeleport(): void {
    this.stepMotion.teleport()
  }

  add<T extends Component>(Class: ComponentClass<T>, props?: Partial<T>): T {
    const component = new Class()
    component.entity = this
    component.game = this.game
    if (props) Object.assign(component, component instanceof Model ? heightmapModelProps(props, this.name) : props)
    this.game.applyParamOverrides(this, component)
    if (component instanceof ShadowLight) this.game.shadows.validateAddition(component)
    this.components.push(component)
    // A stand-in Game (a test's) keeps no index of its Solids.
    this.game.solidIndex?.changed(this)
    component.onReady?.()
    return component
  }

  get<T extends Component>(Class: ComponentClass<T>): T | undefined {
    return this.components.find((c) => c instanceof Class) as T | undefined
  }

  has<T extends Component>(Class: ComponentClass<T>): boolean {
    return this.components.some((c) => c instanceof Class)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    // Immediately, before any onDestroy hook runs, whatever the scope
    // (ADR 0017, CA-5) — `alive` is already false by the time any of this
    // entity's own timers/tweens could observe it.
    this.game.time.cancelOwnedBy(this)
    // Its children go with it, before its own components hear of it (ADR 0050).
    for (const child of [...this.children]) child.destroy()
    for (const c of [...this.components]) c.onDestroy?.()
    this.components.length = 0
    this.game.solidIndex?.remove(this)
    releaseEntity(this)
    this.node.removeFromParent()
    this.game.removeEntity(this)
  }
}
