// Clips on part of the skeleton, over what the rest of the body plays (issue
// #460, ADR 0068). A layer is a mix of its own whose clips hold only the tracks
// of its bones, played by the Animator's one mixer: three averages the actions
// that move a bone by their weights, so weighing the layer's right is all it
// takes, and the base plays as it does without layers.
import * as THREE from 'three/webgpu'
import { modelBones } from '../animation/retarget-clip.js'
import { gltfNodeName } from '../assets/glb-document.js'
import { AnimatorMix, type MixSource } from './animator-mix.js'
import { ClipSource, configured, type AnimatorClipOverride } from './animator-sources.js'
import type { AnimatorLayerState } from './animator-state.js'

/** A part of the skeleton that can play a clip of its own over the rest of the body. */
export interface AnimatorLayer {
  /** The Model's bones it takes, by the names the glb gives them, each with everything under it. */
  bones: string[]
  /** The clip it plays from the start; without one its bones follow the body until `playLayer`. */
  clip?: string
}

/** What the layers read of their Animator, at each use. */
export interface LayerHost {
  /** Its `layers` prop, unchecked. */
  readonly authored: () => unknown
  /** The fade into a clip or, for null, back to the body. */
  readonly fade: (clip: string | null) => number
  /** Warns once per key. */
  readonly warn: (key: string, message: string) => void
}

/** What building the layers reads of the Animator's build. */
export interface LayerBuild {
  /** The Model's clone of the file, where the skeleton is. */
  readonly model: THREE.Object3D
  /** Every clip a layer can play, as the base plays it. */
  readonly animations: readonly THREE.AnimationClip[]
  /** The Animator's per-clip overrides: `loop` and `speed` hold on a layer too. */
  readonly clips: Readonly<Record<string, AnimatorClipOverride>>
  readonly mixer: THREE.AnimationMixer
  /** True in the editor's edit mode, whose preview shows the base alone: no layer is built there. */
  readonly editing: boolean
}

/**
 * The least share of the body a layer's clips are weighed against. A layer at
 * full weight leaves the body none, and no finite weight would silence the base
 * on its bones: over this one, a billionth of the pose is the base's.
 */
const LEAST_BODY = 1e-9

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'

/** An authored layer, or undefined for what is not one (JSON props arrive unchecked). */
function readLayer(layer: unknown): AnimatorLayer | undefined {
  const { bones, clip }: Record<string, unknown> = isRecord(layer) ? layer : {}
  const names: unknown[] = Array.isArray(bones) ? bones : []
  if (names.length === 0 || !names.every(isText)) return undefined
  return clip === undefined || isText(clip) ? { bones: names, clip } : undefined
}

/** The body, as a layer hears it: what sounds on its bones while no clip of its own does. The base plays it, so only its weight counts. */
class BodySource implements MixSource {
  readonly name = 'body'
  readonly finished = false
  readonly time = 0
  readonly progress = 0
  readonly playing = false
  /** The share of the layer's bones left to the base. */
  weight = 0

  start(): void {}

  stop(): void {
    this.weight = 0
  }

  apply(weight: number): void {
    this.weight = weight
  }

  addWeights(): void {}

  addTravel(): void {}
}

/**
 * A clip on a layer. Its action stays scheduled while silent, disabled, so
 * three keeps running the base's actions in the order they have without layers,
 * which is the order it rounds them in.
 */
class LayerClip extends ClipSource {
  constructor(name: string, action: THREE.AnimationAction) {
    super(name, action.play())
    this.stop()
  }

  override stop(): void {
    this.action.enabled = false
  }

  /**
   * Turns the weight the mix gave it into the one that leaves it that share of
   * the bone: three averages it with the base, whose weights add up to 1, so
   * w / body against 1 is w against body.
   */
  weighOver(body: number): void {
    if (this.action.enabled) this.action.setEffectiveWeight(this.action.weight / Math.max(body, LEAST_BODY))
  }
}

/** One layer as it plays: the fades between its clips and the body, which it starts on. */
class PlayingLayer {
  /** True from the end of a one-shot to the next request. */
  finished = false
  private readonly mix = new AnimatorMix()
  private readonly body = new BodySource()

  constructor(
    readonly name: string,
    private readonly clips: ReadonlyMap<string, LayerClip>,
  ) {
    this.mix.enter(this.body, 0)
  }

  /** Whether its last step went to another pose at once. */
  get hasCut(): boolean {
    return this.mix.hasCut
  }

  /** Fades into a clip or, with null, back to the body; a no-op for the one it is on. False when it has no such clip. */
  play(clip: string | null, fade: number): boolean {
    const source = clip === null ? this.body : this.clips.get(clip)
    if (!source) return false
    this.finished = false
    if (source !== this.mix.target) this.mix.enter(source, fade)
    return true
  }

  /** One step of its fades, before the mixer's. */
  step(dt: number): void {
    this.mix.step(dt)
    for (const clip of this.clips.values()) clip.weighOver(this.body.weight)
  }

  /** After the mixer's step: a one-shot that reached its end gives its bones back. */
  settle(fade: number): void {
    if (!this.mix.target?.finished) return
    this.finished = true
    this.mix.enter(this.body, fade)
  }

  inspect(): AnimatorLayerState {
    const { target } = this.mix
    return { current: target && target !== this.body ? target.name : null, weights: this.mix.weights() }
  }
}

/** The layers of one Animator: what the game asked of each, which outlives a rebuild, and the ones the current build plays. */
export class AnimatorLayers {
  /** The last request each layer answered: a clip, or null once stopped. One nobody asked anything of plays its authored `clip`. */
  private readonly requests = new Map<string, string | null>()
  /** The last request of each layer that waits for a build, which may have no such clip. */
  private readonly asked = new Map<string, string | null>()
  private playing: ReadonlyMap<string, PlayingLayer> = new Map()

  constructor(private readonly host: LayerHost) {}

  /** Whether some layer went to another pose at once in the last step. */
  get hasCut(): boolean {
    return [...this.playing.values()].some((layer) => layer.hasCut)
  }

  /** Asks a layer for a clip or, with null, for the body. While the clips are pending the next build answers. */
  request(name: string, clip: string | null, pending: boolean): void {
    if (!Object.hasOwn(this.authored(), name)) {
      this.host.warn(`layer:${name}`, `no layer "${name}"`)
      return
    }
    const layer = pending ? undefined : this.playing.get(name)
    if (layer) this.answer(layer, clip, this.host.fade(clip))
    else this.asked.set(name, clip)
  }

  /** Whether the layer's last request was a one-shot that reached its end. */
  finished(name: string): boolean {
    return this.playing.get(name)?.finished ?? false
  }

  /** Makes the authored layers playable and starts what each was asked for. It runs before the base plays anything (see LayerClip). */
  build(build: LayerBuild): void {
    if (build.editing) return
    const layers = this.readable()
    if (layers.size === 0) return
    const owners = this.boneOwners(layers, build.model)
    this.playing = new Map([...layers.keys()].map((name) => [name, new PlayingLayer(name, layerClips(name, owners, build))]))
    for (const [name, layer] of this.playing) {
      // Nothing sounded on it yet, so what plays cuts in, as the base's first clip does.
      const asked = this.asked.get(name)
      if (asked !== undefined && this.answer(layer, asked, 0)) continue
      const clip = this.requests.has(name) ? this.requests.get(name) : layers.get(name)?.clip
      if (clip) this.play(layer, clip, 0)
    }
  }

  /** Forgets the built layers; the mixer stops their actions with its own. */
  clear(): void {
    this.playing = new Map()
  }

  step(dt: number): void {
    for (const layer of this.playing.values()) layer.step(dt)
  }

  settle(): void {
    for (const layer of this.playing.values()) layer.settle(this.host.fade(null))
  }

  /** The `layers` of the Animator's state, or nothing without one: a snapshot of an Animator with no layers stays as it was. */
  inspect(): { layers?: Record<string, AnimatorLayerState> } {
    if (this.playing.size === 0) return {}
    return { layers: Object.fromEntries([...this.playing].map(([name, layer]) => [name, layer.inspect()])) }
  }

  /** Plays a request and keeps it for the next build. False, with nothing changed, when the layer has no such clip. */
  private answer(layer: PlayingLayer, clip: string | null, fade: number): boolean {
    this.asked.delete(layer.name)
    const plays = this.play(layer, clip, fade)
    if (plays) this.requests.set(layer.name, clip)
    return plays
  }

  private play(layer: PlayingLayer, clip: string | null, fade: number): boolean {
    if (layer.play(clip, fade)) return true
    this.host.warn(`layer:${layer.name}:clip:${clip}`, `layer "${layer.name}": no clip "${clip}"`)
    return false
  }

  /** The authored layers by name; a `layers` that is not an object warns once and counts as none. */
  private authored(): Readonly<Record<string, unknown>> {
    const layers = this.host.authored()
    if (isRecord(layers)) return layers
    this.host.warn('layers', 'layers must be an object of layers by name; none plays')
    return {}
  }

  /** The layers that can play, in declaration order; a malformed one warns once and is left out. */
  private readable(): ReadonlyMap<string, AnimatorLayer> {
    const layers = new Map<string, AnimatorLayer>()
    for (const [name, authored] of Object.entries(this.authored())) {
      const layer = readLayer(authored)
      if (layer) layers.set(name, layer)
      else this.host.warn(`layer:${name}:shape`, `layer "${name}" needs bones, a list with at least one bone name, and its clip, if any, must be a clip's name; it does not play`)
    }
    return layers
  }

  /**
   * The layer each node belongs to: a bone's, with everything under it. A node
   * two layers take is the last declared one's, even while that one is silent,
   * so two layers never mix with each other.
   */
  private boneOwners(layers: ReadonlyMap<string, AnimatorLayer>, model: THREE.Object3D): ReadonlyMap<string, string> {
    const bones = modelBones(model)
    const owners = new Map<string, string>()
    for (const [layer, { bones: names }] of layers) {
      for (const name of names) {
        const bone = bones.get(gltfNodeName(name))
        if (!bone) this.host.warn(`layer:${layer}:bone:${name}`, `layer "${layer}": the Model has no bone "${name}"`)
        bone?.traverse((node) => owners.set(node.name, layer))
      }
    }
    return owners
  }
}

/**
 * Every clip as `layer` plays it, by name: a copy with only the tracks of its
 * nodes. The mixer keeps one action per clip, and the base plays the original.
 */
function layerClips(layer: string, owners: ReadonlyMap<string, string>, { animations, clips, mixer }: LayerBuild): ReadonlyMap<string, LayerClip> {
  return new Map(
    animations.map(({ name, duration, tracks, blendMode }) => {
      const own = tracks.filter((track) => owners.get(THREE.PropertyBinding.parseTrackName(track.name).nodeName) === layer)
      const action = mixer.clipAction(new THREE.AnimationClip(name, duration, own, blendMode))
      return [name, new LayerClip(name, configured(action, clips[name]))]
    }),
  )
}
