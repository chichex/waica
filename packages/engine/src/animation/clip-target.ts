import type { Component } from '../component.js'

/**
 * The Clip Target (issue #166): the one sibling component a StateMachine
 * plays clips through — `AnimatedSprite` in a 2D scene, `Animator` in a 3D
 * one. The machine asks for a clip by name on entering a state, reads which
 * names exist and which one runs, and learns from `clipFinished` that a
 * one-shot clip ended (the `clip:end` trigger). `setFlipX` is the 2D
 * directional contract's mirror, and `flipX` reads it back; a target
 * without them is never flipped.
 */
export interface ClipTarget {
  /** The clip playing now, undefined (or absent) before the first `play`. */
  readonly current?: string
  /** Every name `play` accepts. */
  readonly clipNames: readonly string[]
  /** True once a non-looping clip reached its end; false again after `play`. */
  readonly clipFinished: boolean
  /**
   * True while the target expects clips it cannot list yet (an Animator
   * whose glb is loading): the machine asks for a clip anyway and the target
   * remembers the request. Absent or false, an empty `clipNames` means the
   * target has no clips, and a missing clip warns.
   */
  readonly clipsPending?: boolean
  play(name: string): void
  /**
   * The 2D mirror. A target without it is never flipped: a directional clip
   * resolved through a mirror plays unmirrored there, and the machine warns
   * once per state.
   */
  setFlipX?(flip: boolean): void
  /**
   * Whether it draws mirrored now, as `setFlipX` left it. A 2D parent whose
   * target draws mirrored mirrors the frame its children hang in (ADR 0060).
   */
  readonly flipX?: boolean
}

/**
 * Duck-typed like the facing provider: the first sibling with a `play`
 * function and a `clipNames` member is the target, whatever its class. The
 * member is tested with `in`, never read: a target computes `clipNames` in a
 * getter, and this runs on every Simulation Step of every machine.
 */
export function isClipTarget(component: Component): component is Component & ClipTarget {
  return 'play' in component && typeof component.play === 'function' && 'clipNames' in component
}
