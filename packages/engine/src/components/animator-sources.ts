import * as THREE from 'three/webgpu'
import type { MixSource } from './animator-mix.js'
import type { RootTrack, RootTravel } from './animator-root-track.js'

/** Per-clip overrides, keyed by the glTF's clip name: a one-shot (`loop: false`), a playback rate, a fade-in, root motion and playing in place. */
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
   * clip's weight in the mix. Its height stays in the pose.
   */
  rootMotion?: boolean
  /** True transfers the root's turn around +Y to the entity, independently of travel, keeping tilt in the pose. */
  rootTurn?: boolean
  /**
   * True plays a clip that travels in place (issue #564): its root bone holds
   * still on x and z as with `rootMotion`, and nobody gets that travel. Its
   * height stays in the pose. Ignored beside `rootMotion: true`.
   */
  inPlace?: boolean
}

/** The fade into the clip `name`: its own `clips[name].fade` when that is a finite number ≥ 0, else `fade`, warning for any other value. */
export function fadeOf(
  name: string,
  { clips, fade }: { clips: Readonly<Record<string, AnimatorClipOverride>>; fade: number },
  warn: (message: string) => void,
): number {
  const own: unknown = clips[name]?.fade
  if (own === undefined) return fade
  if (typeof own === 'number' && Number.isFinite(own) && own >= 0) return own
  warn(`clips.${name}.fade must be a number of seconds ≥ 0; fading over ${fade}`)
  return fade
}

/** `action` with its clip's `loop` and `speed` overrides: a one-shot holds its last pose when it ends. */
export function configured(action: THREE.AnimationAction, override: AnimatorClipOverride | undefined): THREE.AnimationAction {
  if (override?.loop === false) {
    action.setLoop(THREE.LoopOnce, 1)
    action.clampWhenFinished = true
  }
  action.timeScale = override?.speed ?? 1
  return action
}

/** A clip of the file as one sound of the mix: its own action, advanced by the mixer at its `speed`. */
export class ClipSource implements MixSource {
  /** The second the step about to run travels from, where the mixer starts it, and how far it moves it. */
  private from = 0
  private placed = 0
  private advance = 0
  /** The second the game chose (issue #562, ADR 0094), waiting for the next step. */
  private asked: number | undefined
  /** True while the game holds it: the action stays paused where it was put. */
  private held = false
  /** True from a start until its first step: nothing of it was shown to travel from. */
  private unstepped = false

  constructor(
    readonly name: string,
    protected readonly action: THREE.AnimationAction,
    /** Its root track when it has root motion (issue #207). */
    private readonly root?: RootTrack,
  ) {}

  /** A `loop: false` clip clamps when it ends, which three marks by pausing it: only a hold pauses an action besides. */
  get finished(): boolean {
    return !this.held && this.action.loop === THREE.LoopOnce && this.action.paused
  }

  get duration(): number {
    return this.action.getClip().duration
  }

  get heldAt(): number | undefined {
    return this.held ? (this.asked ?? this.action.time) : undefined
  }

  get time(): number {
    return this.action.time
  }

  get progress(): number {
    const { duration } = this
    return duration > 0 ? Math.min(this.action.time / duration, 1) : 1
  }

  get playing(): boolean {
    return this.action.isRunning()
  }

  start(at?: number): void {
    this.release()
    this.unstepped = true
    this.action.reset().play()
    if (at !== undefined) this.action.time = this.within(at)
  }

  hold(second: number): void {
    this.held = true
    this.asked = this.within(second)
  }

  resume(at?: number): void {
    if (this.held) {
      this.held = false
      // Whatever second was asked still places it in the next step.
      this.action.paused = false
    }
    if (at === undefined || !this.unstepped) return
    this.asked = undefined
    this.action.time = this.within(at)
  }

  stop(): void {
    this.release()
    this.action.stop()
  }

  apply(weight: number, dt: number): void {
    this.action.setEffectiveWeight(weight)
    const shown = this.action.time
    if (this.asked !== undefined) this.action.time = this.asked
    this.asked = undefined
    if (this.held) this.action.paused = true
    this.placed = this.action.time
    // A clip that took no step yet was put where it is, it did not move there.
    this.from = this.unstepped ? this.placed : shown
    // What three adds to the action's time in the mixer's next update: nothing while the pose holds.
    this.advance = this.action.paused ? 0 : dt * this.action.timeScale
    if (dt > 0) this.unstepped = false
  }

  addWeights(weight: number, into: Record<string, number>): void {
    into[this.name] = (into[this.name] ?? 0) + weight
  }

  /** Its root's travel from where the step began to where the mixer left it, the loops it wrapped counted as three counts them. */
  addTravel(weight: number, into: RootTravel): void {
    const { root } = this
    if (!root) return
    // A clip that does not advance wraps nothing, even held at the very end of its loop.
    const looping = this.advance !== 0 && this.action.loop !== THREE.LoopOnce && root.duration > 0
    const laps = looping ? Math.floor((this.placed + this.advance) / root.duration) : 0
    root.add(weight, into, { from: this.from, to: this.action.time, laps })
  }

  private release(): void {
    this.held = false
    this.asked = undefined
  }

  /** `second` brought into the clip. */
  private within(second: number): number {
    return Math.min(Math.max(second, 0), this.duration)
  }
}

/** One point of a blend as it plays: its clip, threshold and own action, and the clip's length and cycle at its speed. */
export interface BlendPoint {
  readonly clip: string
  readonly at: number
  readonly action: THREE.AnimationAction
  /** The clip's length in seconds. */
  readonly duration: number
  /** Seconds of one cycle at the clip's `speed` override. */
  readonly cycle: number
  /** The clip's root track when it has root motion (issue #207). */
  readonly root?: RootTrack
}

/**
 * A blend as one sound of the mix (issue #205, ADR 0033): its points share
 * one normalized phase, advanced by the step over the cycle interpolated by
 * the points' shares, so walk and run put their feet down together; each
 * point's action sits at that phase of its own clip, weighted by its share.
 */
export class BlendSource implements MixSource {
  private phase = 0
  /** The phase when the last step began, the whole cycles it wrapped and each point's share in it (issue #207). */
  private from = 0
  private laps = 0
  private shares: readonly number[] = []

  constructor(
    readonly name: string,
    private readonly points: readonly BlendPoint[],
    private readonly value: () => number,
  ) {}

  /** A blend loops: it never finishes. */
  get finished(): boolean {
    return false
  }

  /** The phase as seconds of the interpolated cycle. */
  get time(): number {
    return this.phase * this.cycle(blendShares(this.points, this.value()))
  }

  get progress(): number {
    return this.phase
  }

  get playing(): boolean {
    return true
  }

  start(): void {
    this.phase = 0
    for (const point of this.points) point.action.reset().play()
  }

  stop(): void {
    for (const point of this.points) point.action.stop()
  }

  apply(weight: number, dt: number): void {
    const shares = blendShares(this.points, this.value())
    const cycle = this.cycle(shares)
    this.from = this.phase
    this.laps = 0
    this.shares = shares
    if (cycle > 0) {
      this.phase += dt / cycle
      this.laps = Math.floor(this.phase)
      this.phase -= this.laps
    }
    for (const [index, point] of this.points.entries()) {
      point.action.time = this.phase * point.duration
      point.action.setEffectiveWeight(weight * (shares[index] ?? 0))
    }
  }

  addWeights(weight: number, into: Record<string, number>): void {
    const shares = blendShares(this.points, this.value())
    for (const [index, point] of this.points.entries()) {
      const share = shares[index] ?? 0
      if (share > 0) into[point.clip] = (into[point.clip] ?? 0) + weight * share
    }
  }

  /** Each root-motion point's travel over the phase the step advanced, by its share of the blend. */
  addTravel(weight: number, into: RootTravel): void {
    for (const [index, point] of this.points.entries()) {
      const share = weight * (this.shares[index] ?? 0)
      if (!point.root || share <= 0) continue
      point.root.add(share, into, { from: this.from * point.duration, to: this.phase * point.duration, laps: this.laps })
    }
  }

  private cycle(shares: readonly number[]): number {
    return this.points.reduce((sum, point, index) => sum + (shares[index] ?? 0) * point.cycle, 0)
  }
}

/**
 * Each point's share of a 1D blend at `value`: the two points around it,
 * weighted linearly by where it falls between their thresholds; past either
 * end, that end alone. `points` are in threshold order.
 */
export function blendShares(points: readonly { readonly at: number }[], value: number): number[] {
  const shares = points.map(() => 0)
  const last = points.length - 1
  const first = points[0]
  const final = points[last]
  if (!first || !final) return shares
  if (value <= first.at) shares[0] = 1
  else if (value >= final.at) shares[last] = 1
  else {
    const index = points.findIndex((point, i) => i < last && value < (points[i + 1]?.at ?? point.at))
    const low = points[index]?.at ?? first.at
    const high = points[index + 1]?.at ?? low
    const t = high > low ? (value - low) / (high - low) : 1
    shares[index] = 1 - t
    shares[index + 1] = t
  }
  return shares
}
