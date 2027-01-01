import type { PlanarTravel } from './animator-root-track.js'

/** What a layer plays, whatever its mode. */
interface LayerPlay {
  /** The clip it plays; null while its bones follow the body, or are on their way back to it. */
  current: string | null
  /** The weight of each of its clips over the body, only those above 0, the ones fading out included. */
  weights: Record<string, number>
}

interface ReplacingLayerState extends LayerPlay {
  mode?: undefined
}

interface AdditiveLayerState extends LayerPlay {
  mode: 'additive'
  /** How much of what its clips add the pose takes, as `setLayerWeight` left it: `weights` are the fades alone, before it. */
  weight: number
}

/** What `inspect_runtime` shows of one layer of an Animator (issue #460, ADR 0068); an additive one adds its mode and its weight (issue #465, ADR 0073). */
export type AnimatorLayerState = ReplacingLayerState | AdditiveLayerState

/** What `inspect_runtime` shows of an Animator. */
export interface AnimatorState {
  /** False until its clips are there to play, and again while the files of a changed `animationFiles` load. */
  loaded: boolean
  /** The playing clip; null before the first play (an undefined would project as an unsupported marker). */
  current: string | null
  /** The current action's time in seconds (0 with none). */
  time: number
  /** False before the model loaded, with no clip playing, while the game holds the clip (`setClipTime`), or while the pose holds for a changed `animationFiles`. */
  playing: boolean
  /** The pose fingerprint of the rig (see poseHash); empty with no skeleton. */
  poseHash: string
  /** Each glb clip's effective weight, only those above 0, the ones fading out included (issue #205). */
  weights: Record<string, number>
  /** The smoothed value of every parameter the blends read or `setParam` wrote. */
  params: Record<string, number>
  /** The effective root-motion joint, by original glTF name; null when unresolved. */
  rootBone: string | null
  /**
   * How far root motion asked to move the entity on the last Simulation Step,
   * on its parent's (the world's) x and z (issue #207): what it asked, not
   * where the entity ended, since a kinematic body's controller stops short of
   * a wall and a body Rapier has not created yet drops it.
   */
  rootMotion: PlanarTravel
  /** Signed turn around +Y requested on the last Simulation Step, in radians, whether applied or not. */
  rootTurnRadians: number
  /** What each layer plays, by name; absent from an Animator with no layer to play. */
  layers?: Record<string, AnimatorLayerState>
}
