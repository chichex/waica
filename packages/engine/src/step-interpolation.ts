import type * as THREE from 'three/webgpu'
import { ParticleEmitter } from './components/particle-emitter.js'
import { framedPosition } from './entity-hierarchy.js'
import { SIMULATION_STEP } from './fixed-step.js'
import type { Game } from './game.js'
import { projectIsometric } from './projection.js'
import { sceneDrainsOf } from './scene-drains.js'
import { resolveTransforms } from './transform-resolve.js'

/** A position moved for one draw, and the x and y to put back. */
interface Displaced {
  readonly position: THREE.Vector3
  readonly x: number
  readonly y: number
}

/**
 * Draws a 2D scene between its last two Simulation Steps (`GameOptions.interpolate`,
 * ADR 0014). It measures how far each entity and the camera move in a step
 * and, for a draw, takes back the part of it the frame has not reached yet;
 * the exact places come back after the draw, so nothing but the picture ever
 * sees a place in between.
 */
export class StepInterpolation {
  /** Where between the last two steps the last simulating frame was drawn, from 0 to 1. A pause keeps it, so nothing moves on the screen. */
  fraction = 1
  private readonly displaced: Displaced[] = []

  constructor(private readonly game: Game) {}

  stepBegins(): void {
    const { cameraRig, entities, space } = this.game
    if (space === '3d') return
    for (const entity of entities) entity.stepMotion.begin(framedPosition(entity))
    cameraRig.motion.begin(cameraRig.orthographic.position)
  }

  /** The camera has seen every teleport up to here; one made later in the step is for its next one. */
  cameraStepped(): void {
    for (const entity of this.game.entities) entity.stepMotion.teleported = false
  }

  stepEnds(): void {
    const { cameraRig, entities, space } = this.game
    if (space === '3d') return
    for (const entity of entities) entity.stepMotion.end(framedPosition(entity))
    cameraRig.motion.end(cameraRig.orthographic.position)
  }

  /**
   * Moves the entities, and the particles with them, `back` of the last
   * step's motion behind where they stand; 0 draws that step exactly and
   * touches nothing. The camera takes its own part back in `CameraRig.shake`.
   */
  takeBack(back: number): void {
    if (back === 0) return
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
    this.syncParticles(back * SIMULATION_STEP)
  }

  /** Puts back everything `takeBack` moved, exactly, however far it got. */
  putBack(): void {
    if (this.displaced.length === 0) return
    for (const { position, x, y } of this.displaced) {
      position.x = x
      position.y = y
    }
    this.displaced.length = 0
    resolveTransforms(this.game)
  }

  private displace(position: THREE.Vector3, dx: number, dy: number): void {
    this.displaced.push({ position, x: position.x, y: position.y })
    position.x += dx
    position.y += dy
  }

  private syncParticles(behind: number): void {
    for (const { components } of this.game.entities) {
      for (const component of components) {
        if (component instanceof ParticleEmitter) component.syncDrawn(behind)
      }
    }
    sceneDrainsOf(this.game).syncDrawn(behind)
  }
}
