import type * as THREE from 'three/webgpu'
import { ParticleEmitterBase } from './components/particle-emitter-base.js'
import { RigidBody } from './components/rigid-body.js'
import type { Entity } from './entity.js'
import { framedPose } from './entity-hierarchy.js'
import { SIMULATION_STEP } from './fixed-step.js'
import type { Game } from './game.js'
import { projectIsometric } from './projection.js'
import { sceneDrainsOf } from './scene-drains.js'
import { moveBehind, type StepMotion } from './step-motion.js'
import { resolveTransforms } from './transform-resolve.js'

/** Whether a frame between two steps draws the entity away from where it stands: it moved in the last one, or what it hangs from did. */
function isDrawnBehind(entity: Entity): boolean {
  for (let at: Entity | null = entity; at; at = at.parent) if (!at.stepMotion.isStill) return true
  return false
}

/**
 * Draws a scene between its last two Simulation Steps (`GameOptions.interpolate`,
 * ADR 0014, and ADR 0071 for a 3D one). It measures how far each entity and
 * the camera move in a step and, for a draw, takes back the part of it the
 * frame has not reached yet; the exact places come back after the draw, so
 * nothing but the picture ever sees a place in between.
 */
export class StepInterpolation {
  /** Where between the last two steps the last simulating frame was drawn, from 0 to 1. A pause keeps it, so nothing moves on the screen. */
  fraction = 1
  /** How to put back each thing moved for the draw. */
  private readonly restores: (() => void)[] = []

  constructor(private readonly game: Game) {}

  stepBegins(): void {
    this.measure((motion, at, turned) => motion.begin(at, turned))
  }

  /** The camera has seen every teleport up to here; one made later in the step is for its next one. */
  cameraStepped(): void {
    for (const entity of this.game.entities) entity.stepMotion.teleported = false
  }

  stepEnds(): void {
    this.measure((motion, at, turned) => motion.end(at, turned))
  }

  /**
   * Moves the entities, and the particles with them, `back` of the last
   * step's motion behind where they stand; 0 draws that step exactly and
   * touches nothing. A 3D camera goes with them; a 2D one takes its own part
   * back in `CameraRig.shake`.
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
    for (const restore of this.restores) restore()
    this.restores.length = 0
    resolveTransforms(this.game)
    if (this.game.space === '3d') this.refreshMatrices()
  }

  /** Hands each entity's motion, and the scene camera's, the place it is measured at: with its rotation in a 3D scene. */
  private measure(read: (motion: StepMotion, at: THREE.Vector3, turned?: THREE.Quaternion) => void): void {
    const { cameraRig: { motion, sceneCamera }, entities, space } = this.game
    if (space !== '3d') {
      for (const entity of entities) read(entity.stepMotion, framedPose(entity).position)
      read(motion, sceneCamera.position)
      return
    }
    for (const entity of entities) {
      // Rapier moves a child that has a Rigid Body in the world, whatever its parent does.
      const { position, quaternion } = entity.has(RigidBody) ? entity.node : framedPose(entity)
      read(entity.stepMotion, position, quaternion)
    }
    read(motion, sceneCamera.position, sceneCamera.quaternion)
  }

  /** In a 3D scene: the position and the rotation of the entities and of the camera. */
  private takePosesBack(back: number): void {
    const { cameraRig: { motion, sceneCamera }, entities } = this.game
    for (const entity of entities) {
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
