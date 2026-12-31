import { useContext } from 'react'
import type { SceneComponentJson } from '@waica/engine'
import { GlbClipsContext } from './glb-clips'
import { withBrushOption, type CopiesBrush, type CopiesBrushOption } from './model-copies-brush'
import { NumberField } from './NumberField'
import { useModelCopies, type ModelCopiesFacts } from './use-model-copies'

interface Props {
  /** The entity whose Model this is. */
  name: string
  components: readonly SceneComponentJson[]
  brush: CopiesBrush
  onBrush: (brush: CopiesBrush) => void
  onRemoveAll: () => void
}

const MODES = [
  { mode: 'paint', label: 'Paint copies' },
  { mode: 'erase', label: 'Erase copies' },
] as const

const OPTIONS: ReadonlyArray<{ option: CopiesBrushOption; label: string; step: number }> = [
  { option: 'radius', label: 'brush radius (m)', step: 0.5 },
  { option: 'density', label: 'copies per m²', step: 0.5 },
  { option: 'turn', label: 'turn ± (°)', step: 15 },
  { option: 'scale', label: 'size ± (%)', step: 5 },
]

/** The brush over the viewport: its two modes, each off when pressed again, and its options, which hold for any Model. */
function BrushControls({ name, brush, onBrush }: Pick<Props, 'name' | 'brush' | 'onBrush'>) {
  const current = brush.entity === name ? brush.mode : 'off'
  return (
    <>
      <div className="ed-appear-actions">
        {MODES.map(({ mode, label }) => (
          <button
            key={mode}
            type="button"
            className={`ed-mini ${current === mode ? 'is-active' : ''}`}
            aria-pressed={current === mode}
            onClick={() => onBrush({ ...brush, entity: name, mode: current === mode ? 'off' : mode })}
          >
            {label}
          </button>
        ))}
      </div>
      {OPTIONS.map(({ option, label, step }) => (
        <label key={option} className="ed-row">
          <span>{label}</span>
          <NumberField
            step={step}
            value={brush[option]}
            onChange={(text) => {
              // An emptied field is one about to be typed in, not a 0.
              if (text !== '') onBrush(withBrushOption(brush, option, Number(text)))
            }}
          />
        </label>
      ))}
      <div className="ed-hint">{current === 'off' ? 'pick one to use the brush in the viewport' : `drag in the viewport to ${current} · press the button again to select`}</div>
    </>
  )
}

/** How many copies there are; a text that cannot be read has no number to tell. */
function countText({ total, none }: ModelCopiesFacts): string {
  if (none) return 'no copies: it draws one model'
  if (total === null) return 'an unknown number of copies'
  return total === 1 ? '1 copy' : `${total} copies`
}

/** The copies of a Model in a 3D scene (issue #489): how many, the brush that paints and erases them or why there is none, and the way to remove them all. */
export function ModelCopiesCard({ name, components, brush, onBrush, onRemoveAll }: Props) {
  const facts = useModelCopies(components, useContext(GlbClipsContext))
  return (
    <div className="ed-section" role="group" aria-label="Copies">
      <header className="ed-sec-head">Copies</header>
      <div className="ed-hint">{countText(facts)}</div>
      {facts.refusal === null ? (
        <BrushControls name={name} brush={brush} onBrush={onBrush} />
      ) : (
        <div className="ed-hint ed-warn">{`no brush: ${facts.refusal}`}</div>
      )}
      {!facts.none && (
        <button type="button" className="ed-wide" onClick={onRemoveAll}>
          Remove all copies
        </button>
      )}
    </div>
  )
}
