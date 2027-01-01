import type * as THREE from 'three/webgpu'
import { Animator } from './components/animator.js'
import { ParticleEmitterBase } from './components/particle-emitter-base.js'
import { RigidBody } from './components/rigid-body.js'
import type { Entity } from './entity.js'
import { framedPose } from './entity-hierarchy.js'
import { SIMULATION_STEP } from './fixed-step.js'
import type { Game } from './game.js'
import { frustumOf } from './in-view.js'
import { projectIsometric } from './projection.js'
import { sceneDrainsOf } from './scene-drains.js'
import type { SkeletonMotion } from './skeleton-motion.js'
import { moveBehind, type StepMotion } from './step-motion.js'
import { resolveTransforms } from './transform-resolve.js'

/** The skeleton that a frame between two steps poses behind; none once the entity went elsewhere at once, until a step ends. */
function skeletonBehind(entity: Entity): SkeletonMotion | null {
  const skeleton = entity.stepMotion.isCut ? undefined : entity.get(Animator)?.skeleton
  return skeleton && !skeleton.isStill ? skeleton : null
}

/** Whether a frame between two steps draws the entity away from where it stands, or in another pose: it moved in the last one, or what it hangs from did. */
function isDrawnBehind(entity: Entity): boolean {
  for (let at: Entity | null = entity; at; at = at.parent) if (!at.stepMotion.isStill || skeletonBehind(at)) return true
  return false
}

/**
 * Draws a scene between its last two Simulation Steps (`GameOptions.interpolate`,
 * ADR 0014, ADR 0071 for a 3D one and ADR 0074 for its skeletons). It
 * measures how far each entity, each skeleton in view and the camera move in a
 * step and, for a draw, takes back the part of it the frame has not reached
 * yet; the exact places come back after the draw, so nothing but the picture
 * ever sees a place in between.
 */
export class StepInterpolation {
  /** Where between the last two steps the last simulating frame was drawn, from 0 to 1. A pause keeps it, so nothing moves on the screen. */
  fraction = 1
  /** How to put back each thing moved for the draw. */
  private readonly restores: (() => void)[] = []

  constructor(private readonly game: Game) {}

  stepBegins(): void {
    this.measure((motion, at, turned) => motion.begin(at, turned))
    if (this.game.space !== '3d') return
    this.game.cameraRig.measureLookStart()
    const frustum = frustumOf(this.game.camera)
    for (const entity of this.game.entities) entity.get(Animator)?.skeleton.begin(frustum)
  }

  /** The camera has seen every teleport up to here; one made later in the step is for its next one. */
  cameraStepped(): void {
    for (const entity of this.game.entities) entity.stepMotion.teleported = false
  }

  stepEnds(): void {
    // Before the entities, whose own end takes their cuts as done.
    if (this.game.space === '3d') {
      this.endSkeletons()
      this.game.cameraRig.measureLookEnd()
    }
    this.measure((motion, at, turned) => motion.end(at, turned))
  }

  /**
   * Moves the entities, and the particles with them, `back` of the last
   * step's motion behind where they stand; 0 draws that step exactly and
   * touches nothing. A 3D camera and the skeletons go with them; a 2D camera
   * takes its own part back in `CameraRig.shake`.
   */
  takeBack(back: number): void {
    if (back === 0) return
    if (this.game.space === '3d') this.takePosesBack(back)
    else this.takePlacesBack(back)
    this.syncParticles(back * SIMULATION_STEP)
  }

  /** Puts back everything `takeBack` moved, exactly, however far it got. */
  putBack(): void {
    if (this.restores.length === 0) return
    // Last moved, first back: what two of them moved, as a node that two skeletons measure, ends where the first found it.
    for (const restore of this.restores.reverse()) restore()
    this.restores.length = 0
    resolveTransforms(this.game)
    if (this.game.space === '3d') this.refreshMatrices()
  }

  /** Hands each entity's motion, and the scene camera's, the place it is measured at: with its rotation in a 3D scene. */
  private measure(read: (motion: StepMotion, at: THREE.Vector3, turned?: THREE.Quaternion) => void): void {
    const { cameraRig: { motion, sceneCamera }, entities, space } = this.game
    if (space !== '3d') {
      for (const entity of entities) read(entity.stepMotion, entity.parent ? framedPose(entity).position : entity.position)
      read(motion, sceneCamera.position)
      return
    }
    for (const entity of entities) {
      // Rapier moves a child that has a Rigid Body in the world, whatever its parent does.
      const { position, quaternion } = entity.parent && !entity.has(RigidBody) ? framedPose(entity) : entity.node
      read(entity.stepMotion, position, quaternion)
    }
    read(motion, sceneCamera.position, sceneCamera.quaternion)
  }

  /** An entity that went elsewhere at once takes its new pose there at once too. */
  private endSkeletons(): void {
    for (const entity of this.game.entities) {
      const skeleton = entity.get(Animator)?.skeleton
      if (entity.stepMotion.isCut) skeleton?.cut()
      skeleton?.end()
    }
  }

  /** In a 3D scene: the position and the rotation of the entities, of their bones and of the camera. What hangs from a bone follows it. */
  private takePosesBack(back: number): void {
    const { cameraRig: { motion, sceneCamera }, entities } = this.game
    for (const entity of entities) {
      this.restores.push(...(skeletonBehind(entity)?.poseBehind(back) ?? []))
      if (entity.stepMotion.isStill) continue
      const moved = entity.has(RigidBody) ? entity.node : entity.local ?? entity.node
      this.restores.push(moveBehind(moved, entity.stepMotion, back))
    }
    if (!motion.isStill) this.restores.push(moveBehind(sceneCamera, motion, back))
    resolveTransforms(this.game)
  }

  /** In a 2D scene: the x and y of the entities. */
  private takePlacesBack(back: number): void {
    const { entities, projection } = this.game
    const stood = projection === 'isometric' ? entities.map((entity) => ({ entity, x: entity.position.x, y: entity.position.y })) : []
    for (const entity of entities) {
      const { x, y } = entity.stepMotion
      if (x !== 0 || y !== 0) this.displace((entity.local ?? entity).position, -x * back, -y * back)
    }
    resolveTransforms(this.game)
    // By the difference, not projected again from scratch: an onFrame hook may have moved the node on its own.
    for (const { entity, x, y } of stood) {
      const moved = projectIsometric(entity.position.x - x, entity.position.y - y)
      if (moved.x !== 0 || moved.y !== 0) this.displace(entity.node.position, moved.x, moved.y)
    }
  }

  private displace(position: THREE.Vector3, dx: number, dy: number): void {
    const { x, y } = position
    this.restores.push(() => {
      position.x = x
      position.y = y
    })
    position.x += dx
    position.y += dy
  }

  /** The draw left the world matrices of what it moved in between, and a ray of three's reads them as they are. */
  private refreshMatrices(): void {
    const { cameraRig, entities } = this.game
    for (const entity of entities) if (isDrawnBehind(entity)) entity.node.updateMatrixWorld(true)
    cameraRig.sceneCamera.updateMatrixWorld()
  }

  private syncParticles(behind: number): void {
    for (const { components } of this.game.entities) {
      for (const component of components) {
        if (component instanceof ParticleEmitterBase) component.syncDrawn(behind)
      }
    }
    sceneDrainsOf(this.game).syncDrawn(behind)
  }
}
