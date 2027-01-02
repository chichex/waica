import { worldToNormalized, type GameCamera, type ViewCamera, type WorldPoint } from '../camera-projection.js'
import { unprojectIsometric } from '../projection.js'
import type { SceneSpace } from '../scene-space.js'
import type { SoundDistances } from './types.js'

/**
 * Engine constants for CA-8 positional audio, what a game sounds with when it
 * chooses nothing. The two distances can be chosen for the whole game
 * (`game.audio.distances`) and for one sound (`play`), ADR 0096; the shape of
 * the curve and `panDistance` cannot.
 *
 * The attenuation curve mirrors WebAudio's own `PannerNode` "linear"
 * distance model: full volume at or inside `referenceDistance`, a straight
 * ramp down to silence at `maxDistance`, silent beyond it. `panDistance` is
 * the render-space horizontal offset (world units) that reaches full
 * left/right pan.
 */
export const AUDIO_SPATIAL_DEFAULTS = {
  referenceDistance: 3,
  maxDistance: 16,
  panDistance: 6,
} as const

/** 1 at/inside referenceDistance, 0 at/beyond maxDistance, linear in between. */
export function attenuationForDistance(
  distance: number,
  { referenceDistance, maxDistance }: SoundDistances = AUDIO_SPATIAL_DEFAULTS,
): number {
  if (distance <= referenceDistance) return 1
  if (distance >= maxDistance) return 0
  return 1 - (distance - referenceDistance) / (maxDistance - referenceDistance)
}

/** What is wrong with a pair of distances, or null when the curve can use it. */
export function distancesProblem({ referenceDistance, maxDistance }: SoundDistances): string | null {
  if (!Number.isFinite(referenceDistance) || !Number.isFinite(maxDistance)) return 'a distance is not a finite number'
  if (referenceDistance < 0 || maxDistance < 0) return 'a distance is negative'
  if (maxDistance < referenceDistance) return 'maxDistance is below referenceDistance'
  return null
}

/** Maps a render-space horizontal offset (source minus listener) to a [-1, 1] stereo pan. */
export function panForOffset(dx: number): number {
  const { panDistance } = AUDIO_SPATIAL_DEFAULTS
  return Math.max(-1, Math.min(1, dx / panDistance))
}

/**
 * The stereo pan of a world point in a 3D scene: where it lands across the
 * live camera's view, -1 at the left edge to 1 at the right; 0 for a point
 * the camera cannot see in front of it. The camera is read at every call.
 */
export function screenPanOf(camera: () => ViewCamera): (point: WorldPoint) => number {
  return (point) => {
    const at = worldToNormalized(camera(), point)
    return at ? Math.max(-1, Math.min(1, (at.nx - 0.5) * 2)) : 0
  }
}

/**
 * Where the camera hears from (CA-8), in logical coordinates: what distance is
 * measured from while no entity listens, and what a 2D pan always measures
 * from. The camera only ever holds render-space coordinates, so under
 * `projection: 'isometric'` this is the exact inverse of the render projection
 * — without it, distance-based attenuation would measure render-space distance
 * instead of real game distance. In a 3D scene it is the camera in world space.
 */
export function listenerPosition(
  space: SceneSpace,
  camera: GameCamera,
  projection: 'isometric' | null,
): { x: number; y: number; z?: number } {
  const { x, y, z } = camera.position
  if (space === '3d') return { x, y, z }
  return projection === 'isometric' ? unprojectIsometric(x, y) : { x, y }
}
