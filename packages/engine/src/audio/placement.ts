import { Entity } from '../entity.js'
import { AUDIO_SPATIAL_DEFAULTS, attenuationForDistance, distancesProblem, panForOffset } from './spatial.js'
import type { AudioPlayOptions, SoundDistances } from './types.js'

/** Where a positional sound's placement comes from (CA-8): a tracked entity, or a fixed point. */
export type SoundPlacement = { kind: 'entity'; entity: Entity } | { kind: 'point'; x: number; y: number; z: number }

/** What `at` places a sound by; null for a flat one. */
export function resolvePlacement(at: AudioPlayOptions['at']): SoundPlacement | null {
  if (!at) return null
  if (at instanceof Entity) return { kind: 'entity', entity: at }
  return { kind: 'point', x: at.x, y: at.y, z: at.z ?? 0 }
}

/** A logical position; only a 3D scene's camera gives it a z. */
interface EarPosition {
  x: number
  y: number
  z?: number
}

/** What the game chose about how its positional sounds are heard: the two distances and who hears. */
export class Hearing {
  private gameDistances: SoundDistances = {
    referenceDistance: AUDIO_SPATIAL_DEFAULTS.referenceDistance,
    maxDistance: AUDIO_SPATIAL_DEFAULTS.maxDistance,
  }
  private chosenListener: Entity | null = null
  /** What was already warned about: the game's pair, the listener, or a sound's uri. */
  private readonly warned = new Set<string>()

  get distances(): SoundDistances {
    return this.gameDistances
  }

  set distances(value: SoundDistances) {
    if (typeof value !== 'object' || value === null) {
      this.warnOnce('game', 'game.audio.distances takes { referenceDistance, maxDistance }')
      return
    }
    const pair = { referenceDistance: value.referenceDistance, maxDistance: value.maxDistance }
    if (this.usable(pair, 'game', 'game.audio.distances')) this.gameDistances = pair
  }

  /** The entity that hears while it is alive; null is the camera. */
  get listener(): Entity | null {
    return this.chosenListener?.alive ? this.chosenListener : null
  }

  set listener(value: Entity | null) {
    if (value === null || value instanceof Entity) this.chosenListener = value
    else this.warnOnce('listener', 'game.audio.listener takes an Entity or null')
  }

  /** One sound's pair: its own values, the game's for what it leaves out, the game's alone if that makes no sense. */
  distancesFor(uri: string, own: Partial<SoundDistances>): SoundDistances {
    const pair = {
      referenceDistance: own.referenceDistance ?? this.gameDistances.referenceDistance,
      maxDistance: own.maxDistance ?? this.gameDistances.maxDistance,
    }
    return this.usable(pair, `sound:${uri}`, `the distances of "${uri}"`) ? pair : this.gameDistances
  }

  private usable(pair: SoundDistances, key: string, whose: string): boolean {
    const problem = distancesProblem(pair)
    if (problem === null) return true
    const values = `referenceDistance ${pair.referenceDistance}, maxDistance ${pair.maxDistance}`
    this.warnOnce(key, `${whose} not used, ${problem} (${values})`)
    return false
  }

  private warnOnce(key: string, message: string): void {
    if (this.warned.has(key)) return
    this.warned.add(key)
    console.warn(`[waica] audio: ${message}`)
  }
}

/** What one update pass places sounds against: where distance is measured from and how to pan. */
interface PlacementView {
  /** The entity that hears, or the camera. */
  ear: EarPosition
  /** The camera in render space, converted once per pass and only when a 2D sound needs it. */
  cameraRender(): { x: number; y: number }
  toRenderSpace(x: number, y: number): { x: number; y: number }
  /** A 3D scene's pan from where a point lands on screen; absent in a 2D scene. */
  panOf3d?: (source: { x: number; y: number; z: number }) => number
}

/** The camera's z says whether depth counts, so a listening entity's z weighs nothing in a 2D scene. */
function earPosition(camera: EarPosition, listener: Entity | null): EarPosition {
  if (!listener) return camera
  const { x, y, z } = listener.position
  return camera.z === undefined ? { x, y } : { x, y, z }
}

export function placementView(
  hearing: { camera: EarPosition; listener: Entity | null },
  toRenderSpace: PlacementView['toRenderSpace'],
  panOf3d: PlacementView['panOf3d'],
): PlacementView {
  const { camera, listener } = hearing
  let converted: { x: number; y: number } | null = null
  return {
    ear: earPosition(camera, listener),
    toRenderSpace,
    panOf3d,
    cameraRender: () => (converted ??= toRenderSpace(camera.x, camera.y)),
  }
}

/** The attenuation and pan one placed sound has this frame. */
export function placementMix(
  placement: SoundPlacement,
  view: PlacementView,
  distances: SoundDistances,
): { attenuation: number; pan: number } {
  const source = placement.kind === 'entity' ? placement.entity.position : placement
  const { ear } = view
  // Only an ear with a z (a 3D scene) measures depth.
  const depth = ear.z === undefined ? 0 : source.z - ear.z
  const attenuation = attenuationForDistance(Math.hypot(source.x - ear.x, source.y - ear.y, depth), distances)
  if (view.panOf3d) return { attenuation, pan: view.panOf3d(source) }
  return { attenuation, pan: panForOffset(view.toRenderSpace(source.x, source.y).x - view.cameraRender().x) }
}
