import { resolveDirectionalSource, type DirectionalAnimation, type DirectionalClipSource } from './directional.js'

/**
 * How one declared facing of a clip resolves under a directional contract,
 * the same walk the StateMachine takes at runtime:
 * - `drawn`: the clip's own `<clip>-<facing>` art;
 * - `borrowed`: `<clip>-<other>` through the contract's directional
 *   fallbacks, mirrored when `flip` (top-down's `w` playing `walk-e`);
 * - `plain`: the facing-less `<clip>`;
 * - `stand-in`: another state's clip, through the contract's state
 *   fallbacks (`walk` facing `n` playing `idle-n`);
 * - `missing`: nothing; the StateMachine falls back to playing the name.
 */
export type FacingCoverageKind = 'drawn' | 'borrowed' | 'plain' | 'stand-in' | 'missing'

/** One declared facing of a clip: how it resolves and the clip that plays there. */
export interface FacingCoverage {
  facing: string
  kind: FacingCoverageKind
  /** The clip that plays at this facing; undefined when `missing`. */
  clip: string | undefined
  flip: boolean
}

/**
 * A Direction Gap: a clip drawn for some facings and not for others. `clip`
 * is the art to draw (`walk-e`); `coverage` holds the facings it would
 * cover (its own, and the ones the contract mirrors from it) as they
 * resolve today: a stand-in, or nothing.
 */
export interface DirectionGap {
  clip: string
  coverage: FacingCoverage[]
}

function coverageKind(source: DirectionalClipSource, clip: string, facing: string): FacingCoverageKind {
  if (source.clip === undefined) return 'missing'
  if (source.state !== clip) return 'stand-in'
  if (source.direction === undefined) return 'plain'
  return source.direction === facing ? 'drawn' : 'borrowed'
}

/** How `clip` resolves at every facing `animation` declares, against the clips a Clip Target has. */
export function clipCoverage(animation: DirectionalAnimation, clips: Iterable<string>, clip: string): FacingCoverage[] {
  const available = new Set(clips)
  return animation.directions.map((facing) => {
    const source = resolveDirectionalSource(animation, available, clip, facing)
    return { facing, kind: coverageKind(source, clip, facing), clip: source.clip, flip: source.flip }
  })
}

/**
 * Whether `clip` plays something at every facing: the literal name without
 * a contract; under one, the name itself or a resolution at every declared
 * facing (mirrors and state fallbacks included). A contract that declares no
 * facing resolves nothing rather than accepting every clip vacuously.
 */
export function isPlayableClip(clips: Iterable<string>, clip: string, animation: DirectionalAnimation | undefined): boolean {
  const available = new Set(clips)
  if (available.has(clip)) return true
  if (!animation || animation.directions.length === 0) return false
  return clipCoverage(animation, available, clip).every((entry) => entry.kind !== 'missing')
}

/**
 * The facing whose art covers `facing`: the end of its directional fallback
 * chain, a facing the contract draws. A cycle keeps `facing` itself.
 */
export function drawnFacingFor(animation: DirectionalAnimation, facing: string): string {
  const seen = new Set<string>()
  let current = facing
  while (!seen.has(current)) {
    seen.add(current)
    const next = animation.fallbacks?.[current]?.dir
    if (next === undefined) return current
    current = next
  }
  return facing
}

/** The facings a sheet draws under `animation`, in declared order: the ones no directional fallback covers. */
export function drawnFacings(animation: DirectionalAnimation): string[] {
  return animation.directions.filter((facing) => animation.fallbacks?.[facing] === undefined)
}

/**
 * The Direction Gaps of `clip`: nothing when no facing has its own art (a
 * clip drawn for no facing plays its facing-less clip or a state fallback
 * on purpose, as top-down's `attack` plays `idle`), else one per art to
 * draw, for the facings that play a stand-in or nothing.
 */
export function directionGaps(animation: DirectionalAnimation, clips: Iterable<string>, clip: string): DirectionGap[] {
  const coverage = clipCoverage(animation, clips, clip)
  if (!coverage.some((entry) => entry.kind === 'drawn')) return []
  const gaps = new Map<string, FacingCoverage[]>()
  for (const entry of coverage) {
    if (entry.kind !== 'stand-in' && entry.kind !== 'missing') continue
    const art = `${clip}-${drawnFacingFor(animation, entry.facing)}`
    gaps.set(art, [...(gaps.get(art) ?? []), entry])
  }
  return [...gaps].map(([art, facings]) => ({ clip: art, coverage: facings }))
}
