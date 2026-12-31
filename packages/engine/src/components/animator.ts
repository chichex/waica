import * as THREE from 'three/webgpu'
import type { ModelHandle } from '../assets/model-cache.js'
import type { ClipTarget } from '../animation/clip-target.js'
import { poseHash } from '../animation/pose-hash.js'
import { Component, type ComponentSpace, type ParamSpec } from '../component.js'
import { type AnimatorBlend, blendReaders, blendSmoothing, blendsRecord, buildBlendSources } from './animator-blends.js'
export type { AnimatorBlend, AnimatorBlendPoint } from './animator-blends.js'
export { DEFAULT_BLEND_SMOOTHING } from './animator-blends.js'
import { type AnimationFile, animationFileSources, type AnimationFileSource, fileForModel, joinClips, type MappedAnimationFile, onceSettled, sameSource } from './animator-files.js'
export type { MappedAnimationFile } from './animator-files.js'
import { AnimatorMix, type MixSource } from './animator-mix.js'
import { AnimatorParams } from './animator-params.js'
import { buildRootMotion, moveByRootMotion, NO_TRAVEL, travelOfEntity, type PlanarTravel } from './animator-root-motion.js'
import { ClipSource } from './animator-sources.js'
import { Model } from './model.js'

/** Per-clip overrides, keyed by the glTF's clip name: a one-shot (`loop: false`), a playback rate, a fade-in and root motion. */
export interface AnimatorClipOverride {
  /** Defaults to true; false plays the clip once and holds its last pose. */
  loop?: boolean
  /** Playback rate; 1 by default, 2 finishes in half the time. */
  speed?: number
  /** Seconds of fade into this clip (issue #205); without it, the Animator's `fade`. 0 cuts. */
  fade?: number
  /**
   * True moves the entity by the clip's root travel on x and z (issue #207,
   * ADR 0046): its root bone holds still there and the entity, or its
   * kinematic body through the character controller, travels instead, by the
   * clip's weight in the mix. Its height and rotation stay in the pose.
   */
  rootMotion?: boolean
}

/** What `inspect_runtime` shows of an Animator. */
export interface AnimatorState {
  /** False until its clips are there to play, and again while the files of a changed `animationFiles` load. */
  loaded: boolean
  /** The playing clip; null before the first play (an undefined would project as an unsupported marker). */
  current: string | null
  /** The current action's time in seconds (0 with none). */
  time: number
  /** False before the model loaded, with no clip playing, or while the pose holds for a changed `animationFiles`. */
  playing: boolean
  /** The pose fingerprint of the rig (see poseHash); empty with no skeleton. */
  poseHash: string
  /** Each glb clip's effective weight, only those above 0, the ones fading out included (issue #205). */
  weights: Record<string, number>
  /** The smoothed value of every parameter the blends read or `setParam` wrote. */
  params: Record<string, number>
  /**
   * How far root motion asked to move the entity on the last Simulation Step,
   * on its parent's (the world's) x and z (issue #207): what it asked, not
   * where the entity ended, since a kinematic body's controller stops short of
   * a wall and a body Rapier has not created yet drops it.
   */
  rootMotion: PlanarTravel
}

/**
 * Plays the glTF clips of the Model beside it (issue #166, ADR 0029; mixing,
 * issue #205, ADR 0033): the 3D Clip Target. One AnimationMixer over the Model's own clone, one action
 * per clip, advanced by the Simulation Step in onUpdate — nothing runs per
 * render frame, so the pose is deterministic and visible step by step. A
 * StateMachine finds it like it finds an AnimatedSprite and plays the clip of
 * each state; `clip:end` fires when a `loop: false` clip finishes. A `play`
 * before the model loaded is remembered and applied when it settles;
 * otherwise `initialClip` plays then. A fade into a clip lasts its own
 * `clips[name].fade` or `fade`, every sounding clip leaving from the weight
 * it has; `blends` are virtual clips mixing several by a `setParam` value.
 * A clip with `rootMotion` (issue #207, ADR 0046) moves the entity by its
 * root bone's travel on x and z, step by step and by its weight, a kinematic
 * body through the character controller. The clips of its `animationFiles`
 * (issue #441) play as the Model's own do, the ones made for another skeleton
 * once a bone map converts them (issue #449). In a 2D scene it creates nothing.
 */
export class Animator extends Component implements ClipTarget {
  static override componentName = 'Animator'
  static override space: ComponentSpace = '3d'
  static override updateAfter: readonly string[] = ['StateMachine']
  static override params = {
    initialClip: { label: 'Initial clip' },
    fade: { label: 'Fade (s)', min: 0, max: 1, step: 0.05 },
    animationFiles: { label: 'Animation files', kind: 'models' },
  } satisfies Record<string, ParamSpec>
  static override transient = [
    'current', 'mixer', 'sources', 'mix', 'params', 'built', 'requested', 'replaced', 'root', 'warned', 'attached', 'handle', 'files', 'names', 'pending', 'rootBone', 'travel',
  ]

  /** The clip that plays once the model settles, when nothing asked for one before. */
  initialClip = ''
  /** Crossfade between clips, in seconds; 0 cuts. */
  fade = 0.15
  /**
   * Per-clip overrides by glTF clip name (authored in JSON, like
   * AnimatedSprite.clips). `loop`, `speed` and `rootMotion` are read when the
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
   * Other glb files whose clips it plays too (issue #441), each a `waica:` uri
   * or project path as `Model.src` is, loaded once however many characters
   * share them. A file of a skeleton whose bones have the Model's names is
   * listed alone; one made for another skeleton is a `{ file, boneMap }`
   * (issue #449), with the name of one of the registry's `boneMaps` or a map.
   * A name two files have is the Model's clip, else the first file's in this
   * order. The first clip waits for all of them; a changed list builds again:
   * the pose holds while its files load, then the last clip asked for plays.
   */
  animationFiles: (string | MappedAnimationFile)[] = []

  /** The clip playing now; undefined before the first play, and while clips are pending. */
  current: string | undefined

  private mixer: THREE.AnimationMixer | null = null
  /** What `play` accepts, by name, for the current build: the files' clips, then the blends. */
  private readonly sources = new Map<string, MixSource>()
  /** The fades between them. */
  private readonly mix = new AnimatorMix()
  /** The named parameters the blends read; they outlive a rebuild. */
  private readonly params = new AnimatorParams()
  /** Each blend the current build made playable, by name, and the parameter it reads; null before a build. */
  private built: ReadonlyMap<string, string> | null = null
  /** The clip the next build plays: the last one asked for while it is pending. */
  private requested: string | undefined
  /** The clip that played when the pending build was asked for: it goes on when that build has no clip of the name requested. */
  private replaced: string | undefined
  private root: THREE.Object3D | null = null
  private readonly warned = new Set<string>()
  private attached = false
  /** The Model handle the mixer was built over, or is waiting on: a Model rebuild replaces it (review of PR #168). */
  private handle: ModelHandle | null = null
  /** The animation files the last attach asked for, in order; a new list each time, so only the last request builds. */
  private files: readonly AnimationFile[] = []
  /** The clip names, computed once per build: the StateMachine reads them every step. */
  private names: readonly string[] = []
  /** True while a build is expected (the glb, or a changed list's files, are loading): a mixer there already holds its pose. False once built, or once no Model can provide the clips. */
  private pending = false
  /** The bone root motion reads, when a clip of the build has root motion (issue #207). */
  private rootBone: THREE.Bone | null = null
  /** The root travel of the last Simulation Step, as asked of the entity. */
  private travel: Readonly<PlanarTravel> = NO_TRAVEL

  get clipNames(): readonly string[] {
    return this.names
  }

  get clipFinished(): boolean {
    // A held clip, even a finished one, is not the one a build will play.
    return (this.mix.target?.finished ?? false) && !this.clipsPending
  }

  get clipsPending(): boolean {
    return this.pending || this.filesChanged()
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
   */
  play(name: string): void {
    if (this.game.space !== '3d') return
    if (this.filesChanged()) {
      // Changed since the last step: this clip may be one of the new files'.
      this.expectBuild()
      this.attach()
    }
    if (!this.mixer || this.pending) {
      this.requested = name
      return
    }
    const source = this.sources.get(name)
    if (!source) {
      this.warnOnce(name, `[waica] "${this.entity.name}": no clip "${name}"`)
      return
    }
    if (source === this.mix.target && !source.finished) return
    this.current = name
    this.mix.enter(source, this.fadeInto(name))
  }

  /**
   * Aims a named parameter at `value`; the blends reading it follow, smoothed
   * by the first blend that names it (once built, the first one the build made
   * playable). Kept when made before the model loads;
   * a value that is not a finite number is ignored with one warning.
   */
  setParam(name: string, value: number): void {
    if (this.game.space !== '3d') return
    if (!Number.isFinite(value)) {
      this.warnOnce(`param:${name}`, `[waica] "${this.entity.name}": setParam("${name}") needs a finite number; ignored`)
      return
    }
    this.params.set(name, value, this.smoothingOf(name))
  }

  override onUpdate(dt: number): void {
    if (this.game.space !== '3d') return
    this.syncModel()
    this.advance(dt)
    this.moveByRoot()
  }

  /**
   * One step of the parameters, the fades and the mixer while the Game does
   * not simulate (issue #205): the editor's edit-mode preview of a blend
   * drives the selected entity's Animator alone through it, once per frame,
   * following its Model as onUpdate does. In Play it does nothing: onUpdate
   * steps the Animator then.
   */
  previewStep(dt: number): void {
    if (this.game.simulate || this.game.space !== '3d') return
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
    if (this.game.simulate || this.game.space !== '3d' || !this.mixer) return
    this.params.clear()
    this.mix.clear()
    this.current = undefined
    this.requested = undefined
    this.replaced = undefined
    if (this.initialClip && !this.pending) this.play(this.initialClip)
  }

  override onDestroy(): void {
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
      playing: !pending && (target?.playing ?? false),
      poseHash: this.root ? poseHash(this.root) : '',
      weights: this.mix.weights(),
      params: this.params.snapshot(this.blendParams()),
      rootMotion: { ...this.travel },
    }
  }

  /**
   * Moves the entity by the root travel of the step just played (issue #207,
   * ADR 0046). Only a Simulation Step moves it: an edit-mode preview plays
   * root-motion clips in place.
   */
  private moveByRoot(): void {
    const bone = this.pending ? null : this.rootBone
    this.travel = bone && this.mixer ? travelOfEntity(bone, this.entity.node, this.mix.travel()) : NO_TRAVEL
    moveByRootMotion(this.entity, this.travel, (key, message) => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`))
  }

  /** One step of the parameters, then of the fades, then of the mixer. */
  private advance(dt: number): void {
    this.params.step(dt, (name) => this.smoothingOf(name))
    if (!this.mixer || this.pending) return
    this.mix.step(dt)
    this.mixer.update(dt)
  }

  /** The smoothing of the first blend that reads `param`; none without one. */
  private smoothingOf(param: string): number {
    const reader = this.blendReaders().find(([, reads]) => reads === param)
    return reader === undefined ? 0 : blendSmoothing(this.authoredBlends()[reader[0]])
  }

  /** The parameters the blends read, in declaration order. */
  private blendParams(): string[] {
    return [...new Set(this.blendReaders().map(([, param]) => param))]
  }

  /**
   * Each blend's name and the parameter it reads: once built, only the blends
   * the build made playable (one it dropped decides nothing); before, every
   * authored blend that names a parameter.
   */
  private blendReaders(): (readonly [string, string])[] {
    return this.built ? [...this.built] : blendReaders(this.authoredBlends())
  }

  /** The authored blends by name; a `blends` that is not an object (JSON props arrive unchecked) warns once and counts as none. */
  private authoredBlends(): Readonly<Record<string, unknown>> {
    const blends = blendsRecord(this.blends)
    if (blends) return blends
    this.warnOnce('blends', `[waica] "${this.entity.name}": blends must be an object of blends by name; none plays`)
    return {}
  }

  /** The files of `animationFiles` and their bone maps; anything in it that is not one (JSON props arrive unchecked) warns once and counts as none. */
  private fileSources(): AnimationFileSource[] {
    return animationFileSources(this.animationFiles, this.game.registry?.boneMaps, (key, message) => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`))
  }

  /** Whether `animationFiles` lists other files or bone maps, or in another order, than the last attach asked for. */
  private filesChanged(): boolean {
    if (!this.attached) return false
    const sources = this.fileSources()
    return sources.length !== this.files.length || sources.some((source, index) => !sameSource(source, this.files[index]))
  }

  /** The fade into `name`: its own `clips[name].fade` when that is a finite number ≥ 0, else `fade`. */
  private fadeInto(name: string): number {
    const own = this.clips[name]?.fade
    if (own === undefined) return this.fade
    if (typeof own === 'number' && Number.isFinite(own) && own >= 0) return own
    this.warnOnce(`fade:${name}`, `[waica] "${this.entity.name}": clips.${name}.fade must be a number of seconds ≥ 0; fading over ${this.fade}`)
    return this.fade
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
   * Model warns at once, a missing one once it is certain, and either way
   * exactly once. The files are asked for before the Model is looked up, so
   * Assets Ready waits for them whatever the component order.
   */
  private attach(final = false): void {
    const files = this.fileSources().map((source) => ({ ...source, ...this.game.assets.clips(source.url) }))
    this.files = files
    const model = this.entity.get(Model)
    if (!model?.handle) {
      if ((model && !model.src) || final) {
        this.attached = true
        this.pending = false
        this.warnOnce('model', `[waica] "${this.entity.name}": Animator needs a Model with a src beside it; nothing plays`)
      }
      return
    }
    const { handle, src } = model
    this.attached = true
    this.handle = handle
    onceSettled(handle, files, (loaded) => {
      // Only the last request builds: a Model rebuilt or a list changed meanwhile made a newer one, or the next step will.
      if (this.entity.alive && this.files === files && !this.filesChanged()) this.build(handle, src, loaded)
    })
  }

  /** Leaves the next build pending, with the clip playing now as its request unless a `play` made one since. */
  private expectBuild(): void {
    this.replaced = this.current ?? this.replaced
    this.requested ??= this.current
    // As before any play: a script that asks for a clip only when it is not the current one asks again.
    this.current = undefined
    this.attached = false
    this.pending = true
  }

  /** Lets go of the Model's clone and of the files. */
  private release(): void {
    this.dropMixer()
    this.handle = null
    this.files = []
  }

  /** Stops and drops the mixer and its actions; three puts the clone they ran over back in the pose its file was built in. */
  private dropMixer(): void {
    this.mix.clear()
    this.mixer?.stopAllAction()
    if (this.mixer && this.root) this.mixer.uncacheRoot(this.root)
    this.mixer = null
    this.current = undefined
    this.sources.clear()
    this.built = null
    this.names = []
    this.root = null
    this.rootBone = null
    this.travel = NO_TRAVEL
  }

  private build(handle: ModelHandle, src: string, files: readonly AnimationFile[]): void {
    const held = this.mixer !== null
    this.dropMixer()
    const mixer = new THREE.AnimationMixer(handle.root)
    const warn = (key: string, message: string): void => this.warnOnce(key, `[waica] "${this.entity.name}": ${message}`)
    const animations = joinClips(handle, files.map((file) => fileForModel(file, src, { assets: this.game.assets, warn })), (url) => {
      const why = 'has no clip that moves a node of the Model (their bones must have the same names, or a boneMap in src/game.json that pairs them); none of its clips plays'
      this.warnOnce(`file:${url}`, `[waica] "${this.entity.name}": animation file "${url}" ${why}`, 'error')
    })
    const motion = buildRootMotion({ model: handle.root, animations, clips: this.clips, warn })
    this.mixer = mixer
    this.root = handle.root
    this.rootBone = motion.bone
    for (const clip of motion.animations) {
      this.sources.set(clip.name, new ClipSource(clip.name, this.configure(mixer.clipAction(clip), clip.name), motion.tracks.get(clip.name)))
    }
    const authored = this.authoredBlends()
    const blends = buildBlendSources({
      blends: authored,
      clips: this.clips,
      mixer,
      animations: motion.animations,
      roots: motion.tracks,
      value: (param) => this.params.value(param),
      warn,
    })
    for (const blend of blends) this.sources.set(blend.name, blend)
    const playable = new Set(blends.map((blend) => blend.name))
    this.built = new Map(blendReaders(authored).filter(([name]) => playable.has(name)))
    this.names = [...this.sources.keys()]
    this.pending = false
    const first = this.requested ?? this.initialClip
    const { replaced } = this
    this.requested = undefined
    this.replaced = undefined
    if (first) this.play(first)
    if (this.current === undefined && replaced !== undefined && this.sources.has(replaced)) this.play(replaced)
    // The pose goes from the held one to the new clip's, with no frame of the rest in between. In edit mode a stage
    // shows the rest until a preview steps it, as a freshly built one does.
    if (held && this.game.simulate) this.advance(0)
  }

  private configure(action: THREE.AnimationAction, name: string): THREE.AnimationAction {
    const override = this.clips[name]
    if (override?.loop === false) {
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
    }
    action.timeScale = override?.speed ?? 1
    return action
  }

  private warnOnce(key: string, message: string, level: 'warn' | 'error' = 'warn'): void {
    if (this.warned.has(key)) return
    this.warned.add(key)
    console[level](message)
  }
}
