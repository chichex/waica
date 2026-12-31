// The rows of the scene's render options: a number, a color and a switch.
import { NumberField } from '../NumberField'

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

/** A labelled number field inside [min, max], without a limit where one is left out; an unreadable entry is ignored. */
export function NumberRow({ label, value, min, max, step, onValue }: {
  label: string
  value: number
  min?: number
  max?: number
  step: number
  onValue: (value: number) => void
}) {
  return (
    <label className="ed-row">
      <span>{label}</span>
      <NumberField
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(text) => {
          const parsed = Number.parseFloat(text)
          if (Number.isFinite(parsed)) onValue(clamp(parsed, min ?? Number.NEGATIVE_INFINITY, max ?? Number.POSITIVE_INFINITY))
        }}
      />
    </label>
  )
}

/** A labelled `#rrggbb` color field. */
export function ColorRow({ label, value, onValue }: { label: string; value: string; onValue: (value: string) => void }) {
  return (
    <label className="ed-row">
      <span>{label}</span>
      <input type="color" aria-label={label} value={value} onChange={(e) => onValue(e.target.value)} />
    </label>
  )
}

/** A labelled switch with its hint. */
export function Switch({ label, checked, disabled = false, onToggle, hint }: {
  label: string
  checked: boolean
  disabled?: boolean
  onToggle: (on: boolean) => void
  hint: string
}) {
  return (
    <>
      <label className="ed-row">
        <span>{label}</span>
        <input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
      </label>
      <div className="ed-hint">{hint}</div>
    </>
  )
}
