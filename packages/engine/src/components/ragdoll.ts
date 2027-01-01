import { Component, type ComponentSpace } from '../component.js'
import type { RagdollBone } from '../physics-3d/ragdoll-params.js'

/** Lets a 3D character hand its rig to physics and take it back. */
export class Ragdoll extends Component {
  static override componentName = 'Ragdoll'
  static override space: ComponentSpace = '3d'

  /** Author this list in scene or prefab JSON, or leave it empty to use the preset. */
  bones: readonly RagdollBone[] = []
  preset: '' | 'waica:tp-knight' = ''

  get limp(): boolean {
    return this.game.physics.world?.ragdollOf(this.entity)?.owner === this
  }

  /** Returns false without changing the character if its rig or body is not ready or its setup is invalid. */
  goLimp(): boolean {
    return this.game.physics.world?.goLimp(this) ?? false
  }

  /** Restores the walking body and paused animation where the ragdoll ended. */
  recover(): boolean {
    const world = this.game.physics.world
    return world?.ragdollOf(this.entity)?.owner === this && world.recoverRagdoll(this.entity)
  }

  override onDestroy(): void {
    this.recover()
  }
}
