import type { DirectionGap, FacingCoverage } from '@waica/engine'
import { add, type ValidationContext } from './validation-context.js'

/** A state whose clip is drawn for some facings and not others, and where its findings go. */
export interface DirectionGapSite {
  readonly state: string
  /** Whether the state writes its clip out (`clip`), which makes a facing that plays nothing an error. */
  readonly explicit: boolean
  readonly file: string
  readonly ref: string
  readonly context: ValidationContext
}

/** One facing of a gap as the message tells it: `n plays "idle-n"`, `nw plays "idle-ne" mirrored`, `e plays nothing`. */
function facingPlays(entry: FacingCoverage): string {
  if (entry.clip === undefined) return `${entry.facing} plays nothing`
  return `${entry.facing} plays "${entry.clip}"${entry.flip ? ' mirrored' : ''}`
}

function joined(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`
}

/** `State "walk" has no "walk-n" clip, so facing n plays "idle-n".`, or `…, so nothing plays facing e and w.` */
function gapMessage(state: string, gap: DirectionGap): string {
  const consequence = gap.coverage.every((entry) => entry.kind === 'missing')
    ? `nothing plays facing ${joined(gap.coverage.map((entry) => entry.facing))}`
    : `facing ${joined(gap.coverage.map(facingPlays))}`
  return `State "${state}" has no "${gap.clip}" clip, so ${consequence}.`
}

/**
 * `missing-direction` (issue #202): one finding per art a state's drawn clip
 * lacks under the archetype's directional contract (a Direction Gap), naming
 * the clip to draw and what each facing it covers plays today. A stand-in
 * keeps the character animated, so it is a warning; a facing that plays
 * nothing weighs like `missing-clip`: an error when the state writes its clip
 * out, a warning when it plays the clip of its own name.
 */
export function reportDirectionGaps(gaps: readonly DirectionGap[], site: DirectionGapSite): void {
  for (const gap of gaps) {
    const silent = gap.coverage.some((entry) => entry.kind === 'missing')
    add(
      site.context,
      silent && site.explicit ? 'error' : 'warning',
      'missing-direction',
      gapMessage(site.state, gap),
      site.file,
      site.ref,
    )
  }
}
