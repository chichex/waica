import { directionGaps, isPlayableClip, type DirectionalAnimation } from '@waica/engine'

/**
 * What one state's clip lacks among a sprite's clips under the archetype's
 * animation contract (issue #202), by the rule `validate_project` applies:
 * nothing; the whole clip, which plays at no facing or not at all
 * (`missing-clip`); or the directional clips a clip drawn for some facings
 * leaves out (`missing-direction`), by name (`walk-n`).
 */
export type ClipShortfall = { kind: 'none' } | { kind: 'clip' } | { kind: 'directions'; clips: string[] }

export function clipShortfall(clips: readonly string[], clip: string, animation: DirectionalAnimation | undefined): ClipShortfall {
  const gaps = animation ? directionGaps(animation, clips, clip) : []
  if (gaps.length > 0) return { kind: 'directions', clips: gaps.map((gap) => gap.clip) }
  return isPlayableClip(clips, clip, animation) ? { kind: 'none' } : { kind: 'clip' }
}

/** The clip names a shortfall stands for: the clip itself, or its missing directional clips. */
export function missingClipNames(clip: string, shortfall: ClipShortfall): string[] {
  if (shortfall.kind === 'none') return []
  return shortfall.kind === 'clip' ? [clip] : shortfall.clips
}

/**
 * The clips a state can name: under a directional contract, each clip drawn
 * as `<clip>-<facing>` by its plain name first (the StateMachine resolves it
 * by facing), then every clip of the sheet as it is.
 */
export function clipChoices(clips: readonly string[], animation: DirectionalAnimation | undefined): string[] {
  const suffixes = (animation?.directions ?? []).map((facing) => `-${facing}`)
  const drawn = clips.flatMap((clip) => {
    const suffix = suffixes.find((candidate) => clip.endsWith(candidate) && clip.length > candidate.length)
    return suffix ? [clip.slice(0, -suffix.length)] : []
  })
  return [...new Set([...drawn, ...clips])]
}
