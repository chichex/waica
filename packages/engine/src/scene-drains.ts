import type * as THREE from 'three/webgpu'
import type { GameCamera } from './camera-projection.js'
import type { Game } from './game.js'
import { isYSortBatchParticipant, type YSortBatchParticipant } from './render-sort.js'

/**
 * What a scene holds beside its entities and frees with itself, asked on each Simulation Step whether it goes on: a
 * detached render batch, which y-sorts if it is a YSortBatchParticipant too, or a Reflection (issue #553), which draws
 * ahead of the picture.
 */
export interface SceneDrain {
  advanceDrain(dt: number): boolean
  /** Shows its items `behind` seconds before its last Simulation Step, for a frame drawn between two steps. */
  syncDrawn?(behind: number): void
  /** In 3D, turns its items to the camera of the frame about to be drawn. */
  face?(camera: GameCamera): void
  /** In 3D, draws what the picture of this frame is going to read, before any of it is drawn. */
  drawAhead?(renderer: THREE.WebGPURenderer): void
  dispose(): void
}

class SceneDrains {
  private readonly drains: SceneDrain[] = []
  /** The drains whose items did not move in the last Simulation Step: a frame between two steps draws them where they stand. */
  private readonly still = new Set<SceneDrain>()

  /** Takes a drain over; `moved` is false when it was detached in a step before its items moved in it. */
  add(drain: SceneDrain, moved: boolean): void {
    this.drains.push(drain)
    if (!moved) this.still.add(drain)
  }

  advance(dt: number): void {
    this.still.clear()
    let index = 0
    while (index < this.drains.length) {
      const drain = this.drains[index]
      if (drain?.advanceDrain(dt)) index += 1
      else {
        drain?.dispose()
        this.drains.splice(index, 1)
      }
    }
  }

  syncDrawn(behind: number): void {
    for (const drain of this.drains) drain.syncDrawn?.(this.still.has(drain) ? 0 : behind)
  }

  face(camera: GameCamera): void {
    for (const drain of this.drains) drain.face?.(camera)
  }

  drawAhead(renderer: THREE.WebGPURenderer): void {
    for (const drain of this.drains) drain.drawAhead?.(renderer)
  }

  participants(): readonly YSortBatchParticipant[] {
    return this.drains.filter((drain) => isYSortBatchParticipant(drain))
  }

  clear(): void {
    for (const drain of this.drains) drain.dispose()
    this.drains.length = 0
    this.still.clear()
  }
}

const managers = new WeakMap<Game, SceneDrains>()

/** Internal scene-owned drain registry shared by Game and engine render components. */
export function sceneDrainsOf(game: Game): SceneDrains {
  const existing = managers.get(game)
  if (existing) return existing
  const created = new SceneDrains()
  managers.set(game, created)
  return created
}
