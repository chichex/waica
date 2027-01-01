// What the game asks of the base of an Animator: which clip plays and at which
// second (issue #562, ADR 0094), now or, while its clips are pending, once they
// are there. The fades are the mix's; this only decides what reaches it.
import type { AnimatorMix, MixSource } from './animator-mix.js'

/** The one request that waits for a build: the clip, its second and the hold, together. */
interface ClipRequest {
  readonly clip: string
  readonly at: number | undefined
  readonly held: boolean
}

/** What the requests read of their Animator, at each use. */
export interface RequestHost {
  /** The fade into a clip. */
  readonly fade: (clip: string) => number
  /** Warns once per key. */
  readonly warn: (key: string, message: string) => void
}

export class AnimatorRequests {
  private waiting: ClipRequest | undefined
  /** The clip that played when the pending build was asked for: it goes on when that build has no clip of the name requested. */
  private replaced: string | undefined

  constructor(
    private readonly sources: ReadonlyMap<string, MixSource>,
    private readonly mix: AnimatorMix,
    private readonly host: RequestHost,
  ) {}

  /** `second` when it is a finite number; else undefined, with one warning when there was one. */
  finite(second: number | undefined, call: string): number | undefined {
    if (second === undefined || Number.isFinite(second)) return second
    this.host.warn(`clip-time:${call}`, `${call} needs a finite number of seconds; ignored`)
    return undefined
  }

  /** Sounds `name`, from the second `at` if it starts. False, with the clip that plays unchanged, when it is that one or there is none. */
  play(name: string, at: number | undefined): boolean {
    const source = this.sources.get(name)
    if (!source) {
      this.host.warn(name, `no clip "${name}"`)
      return false
    }
    if (at !== undefined && !source.hold) this.warnBlend(name)
    if (source === this.mix.target && !source.finished) {
      source.resume?.(at)
      return false
    }
    this.mix.enter(source, this.host.fade(name), at)
    return true
  }

  /** Holds the clip that plays at `second` or, with null, gives it back to its own advance. */
  setTime(second: number | null): void {
    const source = this.mix.target
    if (!source) this.warnNoClip()
    else if (!source.hold) this.warnBlend(source.name)
    else if (second === null) source.resume?.()
    else source.hold(second)
  }

  /** `play` while the clips are pending: another clip replaces the request, the same one lets go and keeps its second. */
  queuePlay(clip: string, at: number | undefined): void {
    const kept = this.waiting?.clip === clip ? this.waiting.at : undefined
    this.waiting = { clip, at: at ?? kept, held: false }
  }

  /** `setTime` while the clips are pending: on the request there is, else on `initialClip`. */
  queueTime(second: number | null, initialClip: string): void {
    const clip = this.waiting?.clip ?? initialClip
    if (!clip) {
      this.warnNoClip()
      return
    }
    this.waiting = { clip, at: second ?? this.waiting?.at, held: second !== null }
  }

  /** A build is expected: the clip that plays waits for it, with the second it is held at, unless the game asked since. */
  expect(current: string | undefined): void {
    if (current === undefined) return
    const held = this.mix.target?.heldAt
    this.replaced = current
    this.waiting ??= { clip: current, at: held, held: held !== undefined }
  }

  /**
   * Plays what waited, else `initialClip`, on the sources a build just made;
   * the clip it replaces goes on when there is none of that name. Returns the
   * clip that plays.
   */
  answer(initialClip: string): string | undefined {
    const first = this.waiting ?? (initialClip ? { clip: initialClip, at: undefined, held: false } : undefined)
    const { replaced } = this
    this.forget()
    if (first && this.play(first.clip, first.at)) {
      if (first.held && first.at !== undefined) this.setTime(first.at)
      return first.clip
    }
    return replaced !== undefined && this.sources.has(replaced) && this.play(replaced, undefined) ? replaced : undefined
  }

  /** Drops what waits for a build. */
  forget(): void {
    this.waiting = undefined
    this.replaced = undefined
  }

  private warnBlend(name: string): void {
    this.host.warn(`clip-time:blend:${name}`, `"${name}" is a blend, and only a clip takes a second; ignored`)
  }

  private warnNoClip(): void {
    this.host.warn('clip-time:none', 'setClipTime needs a clip playing or asked for; ignored')
  }
}
