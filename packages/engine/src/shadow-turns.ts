import * as THREE from 'three/webgpu'

/** What the choice reads of a light that asks for a shadow. */
export interface ShadowCandidate<Light> {
  readonly light: Light
  readonly intensity: number
  /** How far its shadow reaches, in world units. */
  readonly range: number
  /** Where it shines from, in the world. */
  readonly position: THREE.Vector3
  /** The sphere its shadow never leaves. */
  readonly reach: THREE.Sphere
}

/** What the camera shows: the point it looks at and all that it sees. */
export interface ShadowView {
  readonly focus: THREE.Vector3
  readonly frustum: THREE.Frustum
}

/**
 * What holding a turn is worth: another light has to matter this many times more to take it, and it is lost out of
 * view only this many times further than it is won. A camera that stands on either border changes nothing.
 */
const HOLD_MARGIN = 1.25

/** Simulation Steps a shadow takes to go, and then the next one to come: 0.2 s each. */
export const SHADOW_FADE_STEPS = 12

/** How much a player notices a light: more the stronger it is, the further it reaches and the nearer it is to `focus`. */
function relevanceOf<Light>({ intensity, range, position }: ShadowCandidate<Light>, focus: THREE.Vector3): number {
  const reach = range * range
  return (intensity * reach) / (reach + position.distanceToSquared(focus))
}

/**
 * Which lights have one of the scene's `maxLights` shadows, and how much of it shows (ADR 0067). It holds no GPU
 * resource and reads no clock: each step chooses again from what it is given, so the same steps give the same shadows.
 */
export class ShadowTurns<Light> {
  /** The lights a shadow is for, the one that matters most first; one may still wait for the light before it to fade. */
  private chosen: readonly Light[] = []
  /** The lights that have a shadow, each with the steps it has faded in: never more than `limit`. */
  private readonly shown = new Map<Light, number>()

  constructor(readonly limit: number) {}

  /** The lights that have a shadow now, those that fade out included. */
  get holders(): Light[] {
    return [...this.shown.keys()]
  }

  /** How much of the light's shadow shows, from 0 to 1. */
  weight(light: Light): number {
    return (this.shown.get(light) ?? 0) / SHADOW_FADE_STEPS
  }

  /** Chooses and shows the chosen shadows whole, without a fade. */
  settle(candidates: readonly ShadowCandidate<Light>[], view: ShadowView): void {
    this.chosen = this.choose(candidates, view)
    this.shown.clear()
    for (const light of this.chosen) this.shown.set(light, SHADOW_FADE_STEPS)
  }

  /** One Simulation Step: chooses again and moves every fade on. A light that leaves the candidates casts no shadow to fade. */
  step(candidates: readonly ShadowCandidate<Light>[], view: ShadowView): void {
    this.chosen = this.choose(candidates, view)
    for (const [light, steps] of this.shown) {
      if (candidates.some((candidate) => candidate.light === light)) this.fade(light, steps)
      else this.shown.delete(light)
    }
    for (const light of this.chosen) {
      if (this.shown.size < this.limit && !this.shown.has(light)) this.shown.set(light, 0)
    }
  }

  /** Forgets a light that is gone, so its shadow is free at once. */
  release(light: Light): void {
    this.shown.delete(light)
    this.chosen = this.chosen.filter((other) => other !== light)
  }

  private fade(light: Light, steps: number): void {
    if (this.chosen.includes(light)) this.shown.set(light, Math.min(SHADOW_FADE_STEPS, steps + 1))
    else if (steps > 1) this.shown.set(light, steps - 1)
    else this.shown.delete(light)
  }

  /** The `limit` most relevant lights that reach the view; between equals, the one that holds a turn and then the scene's order. */
  private choose(candidates: readonly ShadowCandidate<Light>[], { focus, frustum }: ShadowView): Light[] {
    return candidates
      .map((candidate, order) => {
        const { light, reach } = candidate
        const margin = this.chosen.includes(light) ? HOLD_MARGIN : 1
        const inView = frustum.intersectsSphere(new THREE.Sphere(reach.center, reach.radius * margin))
        return { light, order, margin, relevance: inView ? relevanceOf(candidate, focus) * margin : 0 }
      })
      .filter(({ relevance }) => relevance > 0)
      .sort((a, b) => b.relevance - a.relevance || b.margin - a.margin || a.order - b.order)
      .slice(0, this.limit)
      .map(({ light }) => light)
  }
}
