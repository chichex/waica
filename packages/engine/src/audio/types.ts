import type { Entity } from '../entity.js'

/**
 * How far a positional sound is heard: full volume up to `referenceDistance`,
 * silence from `maxDistance`, a straight line between the two. Both are finite,
 * neither is negative and the far one is not below the near one; equal values
 * cut the sound off sharply.
 */
export interface SoundDistances {
  readonly referenceDistance: number
  readonly maxDistance: number
}

export interface AudioPlayOptions {
  /** Mixer channel; defaults to 'sfx'. Naming any other channel creates it at volume 1. */
  channel?: string
  /** The sound's own gain, independent of the channel/master mix. Defaults to 1. */
  volume?: number
  loop?: boolean
  /**
   * 'session' survives Game.unloadScene() (CA-7); omitted means scene-scoped
   * — the default, and the common case (ADR 0012).
   */
  scope?: 'session'
  /**
   * Positional playback (CA-8). An `Entity` tracks its current position
   * every frame; a plain `{ x, y }` fixes the placement. Omitted, the sound
   * is flat: no panning, no distance attenuation. Attenuation is computed
   * from the distance to the listener (`game.audio.listener`, the camera
   * when it is null) in logical coordinates; panning is computed from the
   * source and the camera after `game.renderPoint()`, so an isometric source
   * that reads to the right on screen pans right even though its volume
   * reflects real (logical) game distance. In a 3D scene attenuation uses
   * the 3D distance (`z` included) and the pan follows where the source
   * lands on screen. Without other distances (full volume within 3 units,
   * silent at 16) a camera set back from the action plays what it frames
   * quieter: from the default 3D camera, a sound at the centre of the view
   * is at about 37%.
   */
  at?: Entity | { x: number; y: number; z?: number }
  /**
   * This sound's own full-volume distance, over `game.audio.distances`.
   * Only read with `at`.
   */
  referenceDistance?: number
  /** This sound's own silence distance, over `game.audio.distances`. Only read with `at`. */
  maxDistance?: number
}

export interface SoundHandle {
  stop(opts?: { fadeMs?: number }): void
  readonly playing: boolean
  volume: number
}

export interface AudioChannelState {
  volume: number
  muted: boolean
}

export interface LiveSoundInfo {
  uri: string
  channel: string
  scope: 'scene' | 'session'
}
