// The clips of an Animator's layers, as actions of its one mixer: which tracks
// of each clip a layer plays and what they weigh there. A layer that replaces
// (ADR 0068) is averaged with the base, so its actions weigh against it. What an
// additive one (ADR 0073) adds goes over every average, whatever the order of
// the actions, so on the bones that a later layer replaces it is an action of
// its own, which weighs what that layer leaves of the pose below.
import * as THREE from 'three/webgpu'
import { additiveClip } from '../animation/additive-clip.js'
import { ClipSource, configured, type AnimatorClipOverride } from './animator-sources.js'

/** What making a layer's clips reads of the Animator's build. */
export interface ClipBuild {
  /** Every clip a layer can play, as the base plays it. */
  readonly animations: readonly THREE.AnimationClip[]
  /** The Animator's per-clip overrides: `loop` and `speed` hold on a layer too. */
  readonly clips: Readonly<Record<string, AnimatorClipOverride>>
  readonly mixer: THREE.AnimationMixer
}

/**
 * The least share of the body a layer's clips are weighed against. A layer at
 * full weight leaves the body none, and no finite weight would silence the base
 * on its bones: over this one, a billionth of the pose is the base's.
 */
const LEAST_BODY = 1e-9

/** Some tracks of a layer's clip, as one action. */
interface LayerPart {
  readonly action: THREE.AnimationAction
  /** What the action weighs in the mixer while the layer's fades give the clip `fade`. */
  readonly weigh: (fade: number) => number
}

/**
 * A clip on a layer. Its actions stay scheduled while silent, disabled, so
 * three keeps running the base's actions in the order they have without layers,
 * which is the order it rounds them in.
 */
export class LayerClip extends ClipSource {
  private readonly parts: readonly LayerPart[]

  /** Its parts play together: `first`, there even with no track, tells the clip's time and its end. */
  constructor(name: string, first: LayerPart, others: readonly LayerPart[] = []) {
    super(name, first.action)
    this.parts = [first, ...others]
    for (const { action } of this.parts) action.play()
    this.stop()
  }

  override start(): void {
    for (const { action } of this.parts) action.reset().play()
  }

  override stop(): void {
    for (const { action } of this.parts) action.enabled = false
  }

  /** Turns the weight the mix gave it into the one of each part, once the fades of every layer took their step. */
  weigh(): void {
    if (!this.action.enabled) return
    const fade = this.action.weight
    for (const { action, weigh } of this.parts) action.setEffectiveWeight(weigh(fade))
  }
}

/** The name of the node a track moves. */
const nodeOf = (track: THREE.KeyframeTrack): string => THREE.PropertyBinding.parseTrackName(track.name).nodeName

/** The action of a copy of `clip` with only `tracks`, as long as it: the mixer keeps one action per clip, and the base plays the original. */
function actionOf(clip: THREE.AnimationClip, tracks: THREE.KeyframeTrack[], { clips, mixer }: ClipBuild): THREE.AnimationAction {
  return configured(mixer.clipAction(new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode)), clips[clip.name])
}

/**
 * Every clip, by name, on a layer that replaces the pose of the nodes it `has`.
 * three averages the layer's action with the base's, whose weights add up to 1,
 * so with the share `body` of the bone left to the base, w / body against 1 is
 * w against body.
 */
export function replacingClips(has: (node: string) => boolean, body: () => number, build: ClipBuild): ReadonlyMap<string, LayerClip> {
  const weigh = (fade: number): number => fade / Math.max(body(), LEAST_BODY)
  return new Map(build.animations.map((clip) => {
    const own = clip.tracks.filter((track) => has(nodeOf(track)))
    return [clip.name, new LayerClip(clip.name, { action: actionOf(clip, own, build), weigh })]
  }))
}

/** What an additive layer's clips need to know of it and of the layers over it. */
export interface Addition {
  /** Whether it adds to a node. */
  readonly moves: (node: string) => boolean
  /** The layer declared after it that replaces the pose of a node, if one does. */
  readonly coverOf: (node: string) => string | undefined
  /** The share of its bones that a layer's fades leave to the pose below it now. */
  readonly bodyOf: (layer: string) => number
  /** The clip whose first frame every clip is measured from; without one, each from its own. */
  readonly reference: THREE.AnimationClip | undefined
  /** How much of what it adds the pose takes now, from 0 to 1. */
  readonly weight: () => number
}

/** Every clip, by name, on an additive layer: its difference from the reference, in one part per layer that covers some of its bones and one for the rest. */
export function additiveClips({ moves, coverOf, bodyOf, reference, weight }: Addition, build: ClipBuild): ReadonlyMap<string, LayerClip> {
  const cover = (track: THREE.KeyframeTrack): string | undefined => coverOf(nodeOf(track))
  return new Map(build.animations.map((clip) => {
    const own = clip.tracks.filter((track) => moves(nodeOf(track)))
    const added = additiveClip(new THREE.AnimationClip(clip.name, clip.duration, own), reference)
    const part = (by: string | undefined): LayerPart => ({
      action: actionOf(added, added.tracks.filter((track) => cover(track) === by), build),
      weigh: (fade) => fade * weight() * (by === undefined ? 1 : bodyOf(by)),
    })
    const covers = new Set(added.tracks.map(cover).filter((by) => by !== undefined))
    return [clip.name, new LayerClip(clip.name, part(undefined), [...covers].map(part))]
  }))
}
