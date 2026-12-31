// Clips on part of the skeleton, over what the rest of the body plays (issue
// #460, ADR 0068), or added to it (issue #465, ADR 0073). A layer is a mix of
// its own whose clips hold only the tracks of its bones, played by the
// Animator's one mixer (see animator-layer-clips.ts), and the base plays as it
// does without layers.
import * as THREE from 'three/webgpu'
import { gltfNodeName } from '../assets/glb-document.js'
import { keptGltfName } from '../entity-hierarchy.js'
import { additiveClips, type ClipBuild, type LayerClip, replacingClips } from './animator-layer-clips.js'
import { AnimatorMix, type MixSource } from './animator-mix.js'
import type { AnimatorLayerState } from './animator-state.js'

/** A layer whose clip replaces the pose of its bones. */
interface ReplacingLayer {
  mode?: undefined
  /** The Model's bones it takes, by the names the glb gives them, each with everything under it. */
  bones: string[]
  /** The clip it plays from the start; without one its bones follow the body until `playLayer`. */
  clip?: string
}

/** A layer that adds its clip to the pose below: how far the clip goes from a reference pose, on top of whatever the bones are doing. */
interface AdditiveLayer {
  mode: 'additive'
  /** The Model's bones it adds to, named as a replacing layer's; without them, the whole body. */
  bones?: string[]
  /** The clip it plays from the start; without one it adds nothing until `playLayer`. */
  clip?: string
  /** The clip whose first frame is the reference pose of every clip it plays; without one, each clip's own first frame. */
  reference?: string
}

/** A part of the skeleton that can play a clip of its own over the rest of the body or, with `mode: 'additive'`, add it to the pose below. */
export type AnimatorLayer = ReplacingLayer | AdditiveLayer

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
export interface LayerBuild extends ClipBuild {
  /** The Model's clone of the file, where the skeleton is. */
  readonly model: THREE.Object3D
  /** True in the editor's edit mode, whose preview shows the base alone: no layer is built there. */
  readonly editing: boolean
}

type Layers = ReadonlyMap<string, AnimatorLayer>

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const isTextOrNone = (value: unknown): value is string | undefined => value === undefined || isText(value)
const isBoneList = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every(isText)

/** An authored layer, or undefined for what is not one (JSON props arrive unchecked). Only an additive one may leave `bones` out: any other thing there is a mistake, never the whole body. */
function readLayer(layer: unknown): AnimatorLayer | undefined {
  const { mode, bones, clip, reference }: Record<string, unknown> = isRecord(layer) ? layer : {}
  if (!isTextOrNone(clip)) return undefined
  if (mode === undefined) return isBoneList(bones) ? { bones, clip } : undefined
  if (mode !== 'additive' || !isTextOrNone(reference) || !(bones === undefined || isBoneList(bones))) return undefined
  return { mode, bones, clip, reference }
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

/** One layer as it plays: the fades between its clips and the body, which it starts on. */
class PlayingLayer {
  private readonly mix = new AnimatorMix()
  private readonly body = new BodySource()

  constructor(
    readonly name: string,
    private readonly clips: ReadonlyMap<string, LayerClip>,
    /** The weight of an additive layer, as the game has it now; one that replaces has none. */
    private readonly weight?: () => number,
  ) {
    this.mix.enter(this.body, 0)
  }

  /** Whether its last step went to another pose at once. */
  get hasCut(): boolean {
    return this.mix.hasCut
  }

  /** The share of its bones that its fades leave to the pose below it. */
  get bodyShare(): number {
    return this.body.weight
  }

  /** Fades into a clip or, with null, back to the body; a no-op for the one it is on. False when it has no such clip. */
  play(clip: string | null, fade: number): boolean {
    const source = clip === null ? this.body : this.clips.get(clip)
    if (!source) return false
    if (source !== this.mix.target) this.mix.enter(source, fade)
    return true
  }

  /** One step of its fades. */
  step(dt: number): void {
    this.mix.step(dt)
  }

  /** Weighs its actions by the fades, its own and the ones of the layers over it. */
  weigh(): void {
    for (const clip of this.clips.values()) clip.weigh()
  }

  /** After the mixer's step: a one-shot that reached its end gives its bones back. True when one did. */
  settle(fade: number): boolean {
    if (!this.mix.target?.finished) return false
    this.mix.enter(this.body, fade)
    return true
  }

  inspect(): AnimatorLayerState {
    const { target } = this.mix
    const play = { current: target && target !== this.body ? target.name : null, weights: this.mix.weights() }
    return this.weight ? { ...play, mode: 'additive', weight: this.weight() } : play
  }
}

/**
 * The bones a layer can name: the Model's own or, for one of rigid pieces, which
 * has no skeleton, all its nodes. Each answers to the name its glb gives it and
 * then to three's, which is another where the file repeats a name (ADR 0060); a
 * name that several have is the first one's in the tree.
 */
function namedBones(model: THREE.Object3D): ReadonlyMap<string, THREE.Object3D> {
  const nodes: THREE.Object3D[] = []
  model.traverse((node) => {
    nodes.push(node)
  })
  const skeleton = nodes.filter((node) => node instanceof THREE.Bone)
  const bones = skeleton.length > 0 ? skeleton : nodes
  const named = [...bones.map((node) => [keptGltfName(node), node] as const), ...bones.map((node) => [node.name, node] as const)]
  // A Map keeps the last of a key, so the first of a name goes last.
  return new Map(named.filter(([name]) => name !== '').reverse())
}

/**
 * The replacing layer each node belongs to. A node two of them take is the last
 * declared one's, even while that one is silent, so they never mix with each
 * other. An additive layer takes no node from another: it adds to what is there.
 */
function nodeOwners(layers: Layers, nodes: ReadonlyMap<string, ReadonlySet<string>>): ReadonlyMap<string, string> {
  const replacing = [...layers].filter(([, { mode }]) => mode === undefined)
  return new Map(replacing.flatMap(([layer]) => [...(nodes.get(layer) ?? [])].map((node) => [node, layer] as const)))
}

/** The layers of one Animator: what the game asked of each, which outlives a rebuild, and the ones the current build plays. */
export class AnimatorLayers {
  /** What each layer plays when it is built again: the last request it answered, a clip or null once stopped, and null once a one-shot ended. One with no entry plays its authored `clip`. */
  private readonly requests = new Map<string, string | null>()
  /** The last request of each layer that waits for a build, which may have no such clip. */
  private readonly asked = new Map<string, string | null>()
  /** The layers whose one-shot reached its end and that answered no request since. */
  private readonly ended = new Set<string>()
  /** The weight the game gave each additive layer; 1 without an entry. */
  private readonly weights = new Map<string, number>()
  private playing: ReadonlyMap<string, PlayingLayer> = new Map()

  constructor(private readonly host: LayerHost) {}

  /** Whether some layer went to another pose at once in the last step. */
  get hasCut(): boolean {
    return [...this.playing.values()].some((layer) => layer.hasCut)
  }

  /** Asks a layer for a clip or, with null, for the body. While the clips are pending the next build answers. */
  request(name: string, clip: string | null, pending: boolean): void {
    if (!this.has(name)) return
    const layer = pending ? undefined : this.playing.get(name)
    if (layer) this.answer(layer, clip, this.host.fade(clip))
    else this.asked.set(name, clip)
  }

  /** Sets how much of what an additive layer adds the pose takes, from 0 to 1. It is the layer's until the next call, whatever it plays and however often it is built. */
  setWeight(name: string, weight: number): void {
    if (!this.has(name)) return
    if (readLayer(this.authored()[name])?.mode !== 'additive') {
      this.host.warn(`layer:${name}:replaces`, `layer "${name}" is not one that plays as additive, and only those have a weight to set`)
    } else if (!Number.isFinite(weight)) {
      this.host.warn(`layer:${name}:weight`, `setLayerWeight("${name}") needs a finite number; ignored`)
    } else this.weights.set(name, Math.min(Math.max(weight, 0), 1))
  }

  /** Whether the layer's last request was a one-shot that reached its end. */
  finished(name: string): boolean {
    return this.ended.has(name)
  }

  /** Makes the authored layers playable and starts what each was asked for. It runs before the base plays anything (see LayerClip). */
  build(build: LayerBuild): void {
    if (build.editing) return
    const layers = this.readable()
    if (layers.size === 0) return
    this.playing = this.playable(layers, build)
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

  /** One step of every layer, before the mixer's. All the fades go first: what a layer leaves to the pose below also weighs the additive layers under it. */
  step(dt: number): void {
    for (const layer of this.playing.values()) layer.step(dt)
    for (const layer of this.playing.values()) layer.weigh()
  }

  /** After the mixer's step: ends the one-shots that reached their end, for good, so a later build does not play them again. */
  settle(): void {
    for (const [name, layer] of this.playing) {
      if (!layer.settle(this.host.fade(null))) continue
      this.ended.add(name)
      this.requests.set(name, null)
    }
  }

  /** The `layers` of the Animator's state, or nothing without one: a snapshot of an Animator with no layers stays as it was. */
  inspect(): { layers?: Record<string, AnimatorLayerState> } {
    if (this.playing.size === 0) return {}
    return { layers: Object.fromEntries([...this.playing].map(([name, layer]) => [name, layer.inspect()])) }
  }

  /** Plays a request and keeps it for the next build. False, with nothing changed, when the layer has no such clip. */
  private answer(layer: PlayingLayer, clip: string | null, fade: number): boolean {
    this.asked.delete(layer.name)
    if (!this.play(layer, clip, fade)) return false
    this.ended.delete(layer.name)
    this.requests.set(layer.name, clip)
    return true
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

  /** Whether a layer of that name was authored; without one it warns once. */
  private has(name: string): boolean {
    if (Object.hasOwn(this.authored(), name)) return true
    this.host.warn(`layer:${name}`, `no layer "${name}"`)
    return false
  }

  /** The layers that can play, in declaration order; a malformed one warns once and is left out. */
  private readable(): Layers {
    const layers = new Map<string, AnimatorLayer>()
    for (const [name, authored] of Object.entries(this.authored())) {
      const layer = readLayer(authored)
      if (layer) layers.set(name, layer)
      else this.host.warn(`layer:${name}:shape`, `layer "${name}" does not play: its bones must be a list with at least one bone name, which only an additive layer may leave out; its mode, if any, "additive"; and its clip and an additive one's reference, if any, clip names`)
    }
    return layers
  }

  /** Each layer with its clips. Their actions are scheduled in declaration order, which is the one three adds the additive ones in. */
  private playable(layers: Layers, build: LayerBuild): ReadonlyMap<string, PlayingLayer> {
    const nodes = this.nodesOf(layers, build.model)
    const owners = nodeOwners(layers, nodes)
    const order = [...layers.keys()]
    const playing = new Map<string, PlayingLayer>()
    const bodyOf = (name: string): number => playing.get(name)?.bodyShare ?? 1
    for (const [index, [name, layer]] of [...layers].entries()) {
      if (layer.mode === undefined) {
        const clips = replacingClips((node) => owners.get(node) === name, () => bodyOf(name), build)
        playing.set(name, new PlayingLayer(name, clips))
        continue
      }
      const weight = (): number => this.weights.get(name) ?? 1
      const clips = additiveClips({
        moves: (node) => nodes.get(name)?.has(node) ?? true,
        coverOf: (node) => order.slice(index + 1).find((later) => later === owners.get(node)),
        bodyOf,
        reference: this.referenceOf(name, layer, build),
        weight,
      }, build)
      playing.set(name, new PlayingLayer(name, clips, weight))
    }
    return playing
  }

  /** The nodes each layer names: its bones, each with everything under it. An additive layer without `bones` has no entry. */
  private nodesOf(layers: Layers, model: THREE.Object3D): ReadonlyMap<string, ReadonlySet<string>> {
    const bones = namedBones(model)
    const nodes = new Map<string, Set<string>>()
    for (const [layer, { bones: names }] of layers) {
      if (!names) continue
      const under = new Set<string>()
      for (const name of names) {
        const bone = bones.get(gltfNodeName(name))
        if (!bone) this.host.warn(`layer:${layer}:bone:${name}`, `layer "${layer}": the Model has no bone "${name}"`)
        bone?.traverse((node) => under.add(node.name))
      }
      nodes.set(layer, under)
    }
    return nodes
  }

  /** The clip that an additive layer names as its reference; one that no file has warns once and counts as none. */
  private referenceOf(name: string, { reference }: AdditiveLayer, { animations }: LayerBuild): THREE.AnimationClip | undefined {
    if (!reference) return undefined
    const clip = animations.find((each) => each.name === reference)
    if (!clip) this.host.warn(`layer:${name}:reference:${reference}`, `layer "${name}": no clip "${reference}" to be its reference; its clips add their difference from their own first frame`)
    return clip
  }
}
