import type * as THREE from 'three/webgpu'
import type { GameCamera } from './camera-projection.js'
import type { EarlierDraw, FramePass } from './frame-passes.js'
import type { Game } from './game.js'
import { isYSortBatchParticipant, type YSortBatchParticipant } from './render-sort.js'

/**
 * What a scene holds beside its entities and frees with itself, asked on each Simulation Step whether it goes on: a
 * detached render batch, which y-sorts if it is a YSortBatchParticipant too, or a Reflection (issue #553), which draws
 * before the picture.
 */
export interface SceneDrain {
  advanceDrain(dt: number): boolean
  /** Shows its items `behind` seconds before its last Simulation Step, for a frame drawn between two steps. */
  syncDrawn?(behind: number): void
  /** In 3D, turns its items to the camera of the frame about to be drawn. */
  face?(camera: GameCamera): void
  /** In 3D, draws what the picture of this frame is going to read, before any of it is drawn; `frame` is one for all that draw in it. */
  drawBeforePicture?(renderer: THREE.WebGPURenderer, frame: object): void
  /** The renders that `drawBeforePicture` would ask for now, for them to be compiled before it draws them; it draws nothing. */
  recordBeforePicture?(renderer: THREE.WebGPURenderer, frame: object): readonly FramePass[]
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
      if (this.drains[index]?.advanceDrain(dt)) index += 1
      // Out before it is disposed, as one that takes itself out on dispose() finds itself gone.
      else this.drains.splice(index, 1)[0]?.dispose()
    }
  }

  /** Lets go of a drain that ends on its own, and frees what it holds itself. */
  remove(drain: SceneDrain): void {
    const index = this.drains.indexOf(drain)
    if (index !== -1) this.drains.splice(index, 1)
  }

  syncDrawn(behind: number): void {
    for (const drain of this.drains) drain.syncDrawn?.(this.still.has(drain) ? 0 : behind)
  }

  face(camera: GameCamera): void {
    for (const drain of this.drains) drain.face?.(camera)
  }

  /** What the drains draw before one frame's picture, one draw for each: the caller says when each runs. */
  drawsBeforePicture(renderer: THREE.WebGPURenderer): EarlierDraw[] {
    const frame = {}
    return this.drains.flatMap((drain) => (drain.drawBeforePicture
      ? [{
          record: () => drain.recordBeforePicture?.(renderer, frame) ?? [],
          draw: () => drain.drawBeforePicture?.(renderer, frame),
        }]
      : []))
  }

  participants(): readonly YSortBatchParticipant[] {
    return this.drains.filter((drain) => isYSortBatchParticipant(drain))
  }

  clear(): void {
    for (const drain of this.drains.splice(0)) drain.dispose()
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
