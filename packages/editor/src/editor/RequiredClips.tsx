import { clipCoverage, directionGaps, type ClipDef, type DirectionalAnimation, type FacingCoverage, type FacingCoverageKind } from '@waica/engine'
import { clipShortfall, missingClipNames } from '../project/clip-contract'

interface RequiredClipsProps {
  /** The clips the character's states play: each state's `clip`, else its name. */
  required: readonly string[]
  /** The draft's clips. */
  clips: Record<string, ClipDef>
  /** The archetype's directional contract, when its characters face around. */
  animation?: DirectionalAnimation
}

/**
 * The clips the character's states play, checked off against the draft's:
 * by name, or facing by facing under the archetype's directional contract,
 * with the clips still to draw (issue #202).
 */
export function RequiredClips({ required, clips, animation }: RequiredClipsProps) {
  const names = Object.keys(clips)
  const missing = required.flatMap((clip) => missingClipNames(clip, clipShortfall(names, clip, animation)))
  return (
    <div className="ed-contract-list">
      <header className="ed-sec-head">Required clips</header>
      {animation ? (
        <FacingTable required={required} names={names} animation={animation} />
      ) : (
        required.map((name) => {
          const ok = !missing.includes(name)
          return (
            <div key={name} className="ed-row">
              <span>{name}</span>
              <span className={ok ? 'ed-clip-ok' : 'ed-clip-missing'}>{ok ? '✓' : '✗ missing'}</span>
            </div>
          )
        })
      )}
      {animation && missing.length > 0 && <div className="ed-hint ed-warn">missing: {[...new Set(missing)].join(', ')}</div>}
      {missing.length > 0 && <div className="ed-hint">a state without its clip keeps the previous animation at runtime</div>}
    </div>
  )
}

const FACING_MARKS: Readonly<Record<FacingCoverageKind, string>> = {
  drawn: '✓',
  borrowed: '⇋',
  plain: '•',
  'stand-in': '↓',
  missing: '✗',
}

/** What one facing plays, in words: the cell's accessible name and tooltip. */
function facingPlays({ kind, clip = '', flip }: FacingCoverage): string {
  switch (kind) {
    case 'drawn':
      return `draws ${clip}`
    case 'borrowed':
      return `plays ${clip}${flip ? ' mirrored' : ''}`
    case 'plain':
      return `plays ${clip}, drawn for no facing`
    case 'stand-in':
      return `plays ${clip} instead`
    case 'missing':
      return 'plays nothing'
  }
}

interface FacingTableProps {
  required: readonly string[]
  names: readonly string[]
  animation: DirectionalAnimation
}

/** One row per required clip, one column per declared facing, and the marks' legend. */
function FacingTable({ required, names, animation }: FacingTableProps) {
  return (
    <>
      <table className="ed-facing-table">
        <thead>
          <tr>
            <th scope="col">clip</th>
            {animation.directions.map((facing) => (
              <th scope="col" key={facing}>
                {facing}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {required.map((clip) => (
            <FacingRow key={clip} clip={clip} names={names} animation={animation} />
          ))}
        </tbody>
      </table>
      <div className="ed-hint">✓ drawn · ⇋ mirrored · • no facing · ↓ another state’s clip · ✗ nothing</div>
    </>
  )
}

/** One clip's facings, each marked by where its clip comes from; a Direction Gap is marked as one. */
function FacingRow({ clip, names, animation }: { clip: string; names: readonly string[]; animation: DirectionalAnimation }) {
  const gaps = new Set(directionGaps(animation, names, clip).flatMap((gap) => gap.coverage.map((entry) => entry.facing)))
  return (
    <tr>
      <th scope="row">{clip}</th>
      {clipCoverage(animation, names, clip).map((entry) => (
        <td
          key={entry.facing}
          className={`ed-facing is-${entry.kind}${gaps.has(entry.facing) ? ' is-gap' : ''}`}
          title={facingPlays(entry)}
          aria-label={`${clip} ${entry.facing}: ${facingPlays(entry)}`}
        >
          {FACING_MARKS[entry.kind]}
        </td>
      ))}
    </tr>
  )
}
