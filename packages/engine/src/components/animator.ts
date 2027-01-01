import type { AnimationMixer } from 'three/webgpu'
import type { ModelHandle } from '../assets/model-cache.js'
import type { ClipTarget } from '../animation/clip-target.js'
import { poseHash } from '../animation/pose-hash.js'
import { Component, type ComponentSpace, type ParamSpec } from '../component.js'
import { SkeletonMotion } from '../skeleton-motion.js'
import { assembleAnimator } from './animator-assembly.js'
import { type AnimatorBlend, blendReaders, paramsRead, readBlends, smoothingFor } from './animator-blends.js'
import { type BoneTurn, BoneTurns } from './animator-bone-turns.js'
export type { AnimatorBlend, AnimatorBlendPoint } from './animator-blends.js'
export { DEFAULT_BLEND_SMOOTHING } from './animator-blends.js'
import { type AnimationFile, animationFileSources, type AnimationFileSource, AnimatorFiles, type MappedAnimationFile, onceSettled } from './animator-files.js'
export type { MappedAnimationFile } from './animator-files.js'
import { type AnimatorLayer, AnimatorLayers } from './animator-layers.js'
export type { AnimatorLayer } from './animator-layers.js'
import { AnimatorMix, type MixSource } from './animator-mix.js'
import { AnimatorParams } from './animator-params.js'
import { AnimatorRequests } from './animator-requests.js'
import { AnimatorTravel } from './animator-root-motion.js'
import { type AnimatorClipOverride, fadeOf } from './animator-sources.js'
export type { AnimatorClipOverride } from './animator-sources.js'
import type { AnimatorState } from './animator-state.js'
export type { AnimatorLayerState, AnimatorState } from './animator-state.js'
import { Model } from './model.js'

/**
 * Plays the glTF clips of the Model beside it (issue #166, ADR 0029; mixing,
 * issue #205, ADR 0033): the 3D Clip Target. One AnimationMixer over the Model's own clone, one action
 * per clip, advanced by the Simulation Step in onUpdate and never by a render
 * frame, so the pose is deterministic and visible step by step; with
 * `GameOptions.interpolate` only the picture goes between two of them (ADR 0074). A
 * StateMachine finds it like it finds an AnimatedSprite and plays the clip of
 * each state; `clip:end` fires when a `loop: false` clip finishes. A `play`
 * before the model loaded is remembered and applied when it settles;
 * otherwise `initialClip` plays then. A fade into a clip lasts its own
 * `clips[name].fade` or `fade`, every sounding clip leaving from the weight
 * it has; `blends` are virtual clips mixing several by a `setParam` value.
 * A clip with `rootMotion` (issue #207, ADR 0046) moves the entity by its
 * root bone's travel on x and z, step by step and by its weight, a kinematic
 * body through the character controller. A clip with `inPlace` (issue #564)
 * holds its root there the same way and moves nobody. A clip with `rootTurn` also can turn
 * the entity around Y, independently of travel. The clips of its `animationFiles`
 * (issue #441) play as the Model's own do, the ones made for another skeleton
 * once a bone map converts them (issue #449). A layer of `layers` plays a clip
 * on part of the skeleton over all that (issue #460, ADR 0068), or adds it to
 * the pose below (issue #465, ADR 0073), at the game's request: the
 * StateMachine drives the rest of the body and never a layer. The game can also
 * choose the second that the clip of the base shows (`setClipTime`, issue #562,
 * ADR 0094), and turn a bone over what the clips do (`setBoneTurn`, issue #566,
 * ADR 0095). In a 2D scene it creates nothing.
 */
export class Animator extends Component implements ClipTarget {
  static override componentName = 'Animator'
  static override space: ComponentSpace = '3d'
  static override updateAfter: readonly string[] = ['StateMachine']
  static override params = {
    initialClip: { label: 'Initial clip' },
    fade: { label: 'Fade (s)', min: 0, max: 1, step: 0.05 },
    animationFiles: { label: 'Animation files', kind: 'models' },
    rootBone: { label: 'Root motion bone' },
  } satisfies Record<string, ParamSpec>
  static override transient = [
    'current', 'mixer', 'sources', 'mix', 'params', 'built', 'requests', 'warned', 'attached', 'handle', 'files', 'names', 'pending', 'rootTravel', 'layerMix', 'skeleton', 'physicsPose', 'turns',
  ]

  /** The clip that plays once the model settles, when nothing asked for one before. */
  initialClip = ''
  /** Crossfade between clips, in seconds; 0 cuts. */
  fade = 0.15
  /** The joint carrying base clips' root travel, by its original glTF name. Empty uses the top of the first skeleton. Read at build time. */
  rootBone = ''
  /**
   * Per-clip overrides by glTF clip name (authored in JSON, like
   * AnimatedSprite.clips). `loop`, `speed`, `rootMotion`, `rootTurn` and `inPlace` are read when the
   * actions are built, as the model settles, so a change after that applies
   * on the next build (a Model rebuild); `fade` is read at every `play`.
   */
  clips: Record<string, AnimatorClipOverride> = {}
  /**
   * 1D blends by name (`AnimatorBlend`, authored in JSON like `clips`): each
   * is a clip `play` accepts. Its `param` and `points` are read when the
   * actions are built, as the model settles; its `smoothing` every step.
   */
  blends: Record<string, AnimatorBlend> = {}
  /**
   * Parts of the skeleton that can play a clip of their own over the rest of
   * the body, by name (`AnimatorLayer`, authored in JSON like `blends`): see
   * `playLayer`. A bone two of them take is the last one's, even while that one
   * is silent. One with `mode: 'additive'` takes no bone: it adds its clip to
   * the pose that the base and the layers declared before it give, on its bones
   * or, without `bones`, on the whole body, and a later layer that replaces
   * covers it. Read when the actions are built, as the model settles.
   */
  layers: Record<string, AnimatorLayer> = {}
  /**
   * Other glb files whose clips it plays too (issue #441), each a `waica:` uri
   * or project path as `Model.src` is, loaded once however many characters
   * share them. A file of a skeleton whose bones have the Model's names is
   * listed alone; one made for another skeleton is a `{ file, boneMap }`
   * (issue #449), with the name of one of the registry's `boneMaps` or a map.
   * A `{ file, as }` names the clip of a file with exactly one (issue #558), and
   * that name takes the place of the one inside the file.
   * A name two files have is the Model's clip, else the first file's in this
   * order. The first clip waits for all of them; a changed list builds again:
   * the pose holds while its files load, then the last clip asked for plays.
   */
  animationFiles: (string | MappedAnimationFile)[] = []

  /** The clip playing now; undefined before the first play, and while clips are pending. */
  current: string | undefined

  /** @internal The clone the mixer poses, and what the last Simulation Step moved of it; read by a frame drawn between two steps. */
  readonly skeleton = new SkeletonMotion()

  private mixer: AnimationMixer | null = null
  /** What `play` accepts, by name, for the current build: the files' clips, then the blends. */
  private readonly sources = new Map<string, MixSource>()
  /** The fades between them. */
  private readonly mix = new AnimatorMix()
  /** The named parameters the blends read; they outlive a rebuild. */
  private readonly params = new AnimatorParams()
  /** Each blend the current build made playable, by name, and the parameter it reads; null before a build. */
  private built: ReadonlyMap<string, string> | null = null
  /** What the game asked of the base: applied at once, or kept for the next build while it is pending. */
  private readonly requests = new AnimatorRequests(this.sources, this.mix, {
    fade: (clip) => this.fadeInto(clip),
    warn: (key, message) => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`),
  })
  private readonly warned = new Set<string>()
  private attached = false
  /** The Model handle the mixer was built over, or is waiting on: a Model rebuild replaces it (review of PR #168). */
  private handle: ModelHandle | null = null
  /** The animation files the last attach asked for, in order; a new list each time, so only the last request builds. */
  private readonly files = new AnimatorFiles()
  /** The clip names, computed once per build: the StateMachine reads them every step. */
  private names: readonly string[] = []
  /** True while a build is expected (the glb, or a changed list's files, are loading): a mixer there already holds its pose. False once built, or once no Model can provide the clips. */
  private pending = false
  private physicsPose = false
  /** The turns of `setBoneTurn`, over what the clips leave. */
  private readonly turns = new BoneTurns((key, message) => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`))
  private readonly rootTravel = new AnimatorTravel((key, message) => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`))
  /** The clips on part of the body, over the mix. */
  private readonly layerMix = new AnimatorLayers({
    authored: () => this.layers,
    fade: (clip) => (clip === null ? this.fade : this.fadeInto(clip)),
    warn: (key, message) => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`),
  })

  get clipNames(): readonly string[] {
    return this.names
  }

  get clipFinished(): boolean {
    // A held clip, even a finished one, is not the one a build will play.
    return (this.mix.target?.finished ?? false) && !this.clipsPending
  }

  get clipsPending(): boolean {
    return !this.physicsPose && (this.pending || this.filesChanged())
  }

  /**
   * How far the playing clip is, from 0 at its start to 1 at its end (issue
   * #181): its time over its duration, so a finished one-shot holds 1 and a
   * loop starts over at 0. 0 while nothing plays or the clips are pending.
   */
  get clipProgress(): number {
    return this.clipsPending ? 0 : (this.mix.target?.progress ?? 0)
  }

  override onReady(): void {
    if (this.game.space !== '3d') return
    this.pending = true
    this.attach()
  }

  /**
   * Plays a clip: a no-op for the running one, a restart for a finished one,
   * and from any other a fade over the clip's own `clips[name].fade`, else
   * `fade` seconds, every sounding clip leaving from the weight it has (ADR 0033).
   * While clips are pending, the last one asked for plays once they are there.
   * A clip held by `setClipTime` goes on by itself from where it is. `at` is the
   * second a clip starts at (issue #562): it places one that starts, or that
   * started and took no step yet, and moves no other.
   */
  play(name: string, { at }: { at?: number } = {}): void {
    if (this.physicsPose || this.game.space !== '3d') return
    this.followFiles()
    const second = at === undefined ? undefined : this.requests.finite(at, 'play')
    if (!this.mixer || this.pending) this.requests.queuePlay(name, second)
    else this.turns.beneath(() => { if (this.requests.play(name, second)) this.current = name })
  }

  /**
   * Holds the clip that plays at `second` (issue #562, ADR 0094), until another
   * one, a `play`, or null, which gives it back to its own advance from there.
   * It shows from the next step of the Animator, with its fades and layers as
   * ever, and a held clip never finishes. A second outside the clip is brought
   * to its start or its end. Root motion travels what the root does between the
   * second shown and the new one. On a blend, without a clip, or for a value
   * that is not a finite number, it warns once and changes nothing.
   */
  setClipTime(second: number | null): void {
    if (this.physicsPose || this.game.space !== '3d') return
    if (second !== null && this.requests.finite(second, 'setClipTime') === undefined) return
    this.followFiles()
    if (!this.mixer || this.pending) this.requests.queueTime(second, this.initialClip)
    else this.requests.setTime(second)
  }

  /** How many seconds the clip `name` lasts; undefined for a blend, for no clip of that name and while clips are pending. */
  clipDuration(name: string): number | undefined {
    return this.clipsPending ? undefined : this.sources.get(name)?.duration
  }

  /**
   * Plays a clip on the bones of `layers[layer]`, over what the rest of the
   * body plays (issue #460, ADR 0068). It fades in and starts over as `play`
   * does, with the clip's own `clips[clip]`; a one-shot gives the bones back to
   * the body when it ends, over `fade`. It is a clip of the files, never a
   * blend, and its root motion moves nothing. Asked for while clips are pending,
   * it plays once they are there. On an additive layer (issue #465, ADR 0073)
   * what plays is how far the clip goes from its reference pose.
   */
  playLayer(layer: string, clip: string): void {
    if (!this.physicsPose && this.game.space === '3d') this.turns.beneath(() => this.layerMix.request(layer, clip, this.clipsPending))
  }

  /** Gives the layer's bones back to the body over `fade` seconds, from the weight its clip has. */
  stopLayer(layer: string): void {
    if (!this.physicsPose && this.game.space === '3d') this.turns.beneath(() => this.layerMix.request(layer, null, this.clipsPending))
  }

  /**
   * How much of what an additive layer adds the pose takes (issue #465, ADR
   * 0073), from the next step on: 0 leaves exactly the pose below and 1, where
   * every layer starts, adds it whole; a value outside is brought to the nearest
   * of the two. The layer's fades are multiplied by it, and it holds through
   * them, `stopLayer`, another clip and a rebuilt Model. On a layer that
   * replaces, or for a value that is not a finite number, it warns once and
   * changes nothing.
   */
  setLayerWeight(layer: string, weight: number): void {
    if (!this.physicsPose && this.game.space === '3d') this.layerMix.setWeight(layer, weight)
  }

  /**
   * Whether the clip last asked of the layer was a one-shot (`loop: false`)
   * that reached its end: true from that step until the next `playLayer` or
   * `stopLayer` on it. A rebuilt Model does not play it again, and until its
   * clips are there this is false, as `clipFinished` is.
   * `clipFinished` speaks for the rest of the body alone.
   */
  layerFinished(layer: string): boolean {
    return !this.clipsPending && this.layerMix.finished(layer)
  }

  /**
   * Turns a bone of the Model over the pose of the clips (issue #566, ADR 0095):
   * `[x, y, z]` radians around the axes of the character, this entity, in XYZ
   * order as its `rotation` takes them. `bone` is its original glTF name, as in
   * `rootBone`. The turn is applied once in each step of the Animator over what
   * the clips left, whether or not they moved the bone, and never adds up; of
   * several bones of one chain, from the parent to the child. It holds until the
   * next call for that bone, and `null` takes it out. A change shows in the next
   * update of the Animator. A body that physics took over is left alone, and the
   * last turn given holds once it is back. A bone the Model does not have, or a
   * value that is not three finite numbers, warns once and changes nothing.
   */
  setBoneTurn(bone: string, turn: BoneTurn | null): void {
    if (this.game.space === '3d') this.turns.set(bone, turn)
  }

  /**
   * Aims a named parameter at `value`; the blends reading it follow, smoothed
   * by the first blend that names it (once built, the first one the build made
   * playable). Kept when made before the model loads;
   * a value that is not a finite number is ignored with one warning.
   */
  setParam(name: string, value: number): void {
    if (this.physicsPose || this.game.space !== '3d') return
    if (!Number.isFinite(value)) {
      this.warnOnce(`param:${name}`, `[waica] "${this.entity.name}": setParam("${name}") needs a finite number; ignored`)
      return
    }
    this.params.set(name, value, this.smoothingOf(name))
  }

  override onUpdate(dt: number): void {
    if (this.physicsPose || this.game.space !== '3d') return
    this.syncModel()
    this.advance(dt)
    const local = !this.pending && this.rootTravel.canMove ? this.mix.travel() : undefined
    this.rootTravel.sample(this.entity, local)
  }

  /** @internal Applies body-backed travel and adds the clip's turn to the facing left by all component updates. */
  applyPendingRootMotion(): boolean {
    return !this.physicsPose && this.rootTravel.applyAfterUpdates(this.entity)
  }

  /** @internal Physics takes over the current rig without replacing the mixer or any of its actions. */
  holdPoseForPhysics(): void {
    this.physicsPose = true
    this.current = this.mix.target?.name
    this.rootTravel.sample(this.entity, undefined)
    this.skeleton.cut()
  }

  /** @internal The bone locals have been put back; give the same mixer control again. */
  resumePoseFromPhysics(): void {
    this.physicsPose = false
    this.files.ignore(this.fileSources())
    this.pending = false
    this.requests.forget()
    this.attached = true
    this.advance(0)
    this.skeleton.cut()
  }

  /**
   * One step of the parameters, the fades and the mixer while the Game does
   * not simulate (issue #205): the editor's edit-mode preview of a blend
   * drives the selected entity's Animator alone through it, once per frame,
   * following its Model as onUpdate does. In Play it does nothing: onUpdate
   * steps the Animator then.
   */
  previewStep(dt: number): void {
    if (this.physicsPose || this.game.simulate || this.game.space !== '3d') return
    this.syncModel()
    this.advance(dt)
  }

  /**
   * Ends an edit-mode preview (issue #205) as a freshly built stage starts:
   * no parameter written, every clip stopped (three puts the rig back in the
   * pose its file was built in) and `initialClip`, if any, asked for again
   * from its start; while clips are pending, what the preview asked for is
   * forgotten and their build starts so. In Play, or before the model loads, it
   * does nothing.
   */
  previewReset(): void {
    if (this.physicsPose || this.game.simulate || this.game.space !== '3d' || !this.mixer) return
    this.params.clear()
    this.turns.restore()
    this.mix.clear()
    this.current = undefined
    this.requests.forget()
    if (this.initialClip && !this.pending) this.play(this.initialClip)
  }

  override onDestroy(): void {
    const world = this.game.physics.world
    if (world?.ragdollOf(this.entity)?.animator === this) world.recoverRagdoll(this.entity)
    this.release()
    this.pending = false
    this.attached = false
  }

  override inspectState(): AnimatorState {
    const target = this.mix.target
    const pending = this.clipsPending
    return {
      loaded: this.mixer !== null && !pending,
      current: this.current ?? null,
      time: target?.time ?? 0,
      playing: !this.physicsPose && !pending && (target?.playing ?? false),
      poseHash: this.skeleton.root ? poseHash(this.skeleton.root) : '',
      weights: this.mix.weights(),
      params: this.params.snapshot(paramsRead(this.blendReaders())),
      ...this.rootTravel.inspect(),
      ...this.layerMix.inspect(),
    }
  }

  /** One step of the parameters, then of the fades, then of the mixer, with the turns of the bones over it. */
  private advance(dt: number): void {
    this.params.step(dt, (name) => this.smoothingOf(name))
    // Before the fades: one that ends stops its actions, which writes their bones.
    this.turns.restore()
    if (this.mixer && !this.pending) {
      this.mix.step(dt)
      this.layerMix.step(dt)
      this.mixer.update(dt)
      if (this.mix.hasCut || this.layerMix.hasCut) this.skeleton.cut()
      this.layerMix.settle()
    }
    // While clips are pending too, over the pose there is.
    if (this.handle) this.turns.apply(this.handle.root, this.entity.node, this.mixer !== null)
  }

  /** The smoothing of the first blend that reads `param`; none without one. */
  private smoothingOf(param: string): number {
    return smoothingFor(param, this.blendReaders(), () => this.authoredBlends())
  }

  /**
   * Each blend's name and the parameter it reads: once built, only the blends
   * the build made playable (one it dropped decides nothing); before, every
   * authored blend that names a parameter.
   */
  private blendReaders(): (readonly [string, string])[] {
    return this.built ? [...this.built] : blendReaders(this.authoredBlends())
  }

  /** The authored blends by name, as far as they can be read. */
  private authoredBlends(): Readonly<Record<string, unknown>> {
    return readBlends(this.blends, (message) => this.warnOnce('blends', `[waica] "${this.entity.name}": ${message}`))
  }

  /** The files of `animationFiles` and their bone maps; anything in it that is not one (JSON props arrive unchecked) warns once and counts as none. */
  private fileSources(): AnimationFileSource[] {
    return animationFileSources(this.animationFiles, this.game.registry?.boneMaps, (key, message) => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`))
  }

  /** Whether `animationFiles` lists other files or bone maps, or in another order, than the last attach asked for. */
  private filesChanged(): boolean {
    return this.attached && this.files.changed(this.fileSources())
  }

  /** The fade into `name`: its own `clips[name].fade` or `fade`. */
  private fadeInto(name: string): number {
    return fadeOf(name, this, (message) => this.warnOnce(`fade:${name}`, `[waica] "${this.entity.name}": ${message}`))
  }

  /**
   * Keeps the mixer on the Model's current clone. A rebuilt Model (a new src
   * or shape) draws a new clone: the mixer over the old one would animate a
   * graph nobody draws, so it is torn down and the clip it was playing is
   * asked for again on the new one. A changed `animationFiles` asks for it
   * again too, but the mixer stays until the files load, holding the pose. A
   * Model listed after the Animator, which onReady could not see, is attached
   * here.
   */
  private syncModel(): void {
    const redrawn = this.attached && (this.entity.get(Model)?.handle ?? null) !== this.handle
    if (redrawn || this.filesChanged()) this.expectBuild()
    if (redrawn) this.release()
    if (!this.attached) this.attach(true)
  }

  /**
   * Takes the sibling Model's handle and builds the mixer when it and the
   * animation files settle. A Model later in the component order is not there
   * at onReady, so the first onUpdate tries once more (`final`); a primitive
   * Model warns at once, a missing one or one that draws copies (issue #482)
   * once it is certain, and either way exactly once. The files are asked for before the Model is looked up, so
   * Assets Ready waits for them whatever the component order.
   */
  private attach(final = false): void {
    const files = this.files.load(this.fileSources(), this.game.assets)
    const model = this.entity.get(Model)
    if (!model?.handle) {
      if ((model && !model.src) || final) {
        this.attached = true
        this.pending = false
        const why = model?.src ? 'the copies of a Model are not animated' : 'Animator needs a Model with a src beside it'
        this.warnOnce(`model:${why}`, `[waica] "${this.entity.name}": ${why}; nothing plays`)
      }
      return
    }
    const { handle, src } = model
    this.attached = true
    this.handle = handle
    onceSettled(handle, files, (loaded) => {
      // Only the last request builds: a Model rebuilt or a list changed meanwhile made a newer one, or the next step will.
      if (this.physicsPose || !this.pending || !this.entity.alive) return
      if (this.files.isLatest(files) && !this.filesChanged()) this.build(handle, src, loaded)
    })
  }

  /** `animationFiles` changed since the last step: what is asked now may be about the new files. */
  private followFiles(): void {
    if (!this.filesChanged()) return
    this.expectBuild()
    this.attach()
  }

  /** Leaves the next build pending, with the clip playing now as its request unless the game made one since. */
  private expectBuild(): void {
    this.requests.expect(this.current)
    // As before any play: a script that asks for a clip only when it is not the current one asks again.
    this.current = undefined
    this.attached = false
    this.pending = true
  }

  /** Lets go of the Model's clone and of the files. */
  private release(): void {
    this.dropMixer()
    this.handle = null
    this.files.ignore()
  }

  /** Stops and drops the mixer and its actions; three puts the clone they ran over back in the pose its file was built in. */
  private dropMixer(): void {
    this.turns.restore()
    this.mix.clear()
    this.layerMix.clear()
    this.mixer?.stopAllAction()
    if (this.mixer && this.skeleton.root) this.mixer.uncacheRoot(this.skeleton.root)
    this.mixer = null
    this.current = undefined
    this.sources.clear()
    this.built = null
    this.names = []
    this.skeleton.follow(null)
    this.rootTravel.follow(null)
  }

  private build(handle: ModelHandle, src: string, files: readonly AnimationFile[]): void {
    const held = this.mixer !== null
    this.dropMixer()
    const { mixer, motion, sources, readers } = assembleAnimator(this, {
      model: handle, src, files, layerMix: this.layerMix, authoredBlends: () => this.authoredBlends(), value: (param) => this.params.value(param),
      warn: (key, message, level) => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`, level),
    })
    this.mixer = mixer
    this.skeleton.follow(handle.root)
    this.rootTravel.follow(motion)
    for (const source of sources) this.sources.set(source.name, source)
    this.built = readers
    this.names = [...this.sources.keys()]
    this.pending = false
    this.current = this.requests.answer(this.initialClip)
    // The pose goes from the held one to the new clip's, with no frame of the rest in between. In edit mode a stage
    // shows the rest until a preview steps it, as a freshly built one does.
    if (!this.game.simulate) return
    if (held) this.advance(0)
    else this.turns.apply(handle.root, this.entity.node, true)
  }

  private warnOnce(key: string, message: string, level: 'warn' | 'error' = 'warn'): void {
    if (this.warned.has(key)) return
    this.warned.add(key)
    console[level](message)
  }
}
