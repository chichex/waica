import type { ReactNode } from 'react'

interface CommittedNumberProps {
  name: ReactNode
  value: unknown
  placeholder?: string
  step?: number
  onChange: (number: number) => void
}

/** One confirmed number edit, not one structural rebuild per digit. */
export function CommittedNumber({ name, value, placeholder, step, onChange }: CommittedNumberProps) {
  const text = typeof value === 'number' ? String(value) : ''
  return (
    <label className="ed-row">
      {name}
      <input key={text} type="number" step={step ?? 'any'} defaultValue={text} placeholder={placeholder}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
        onBlur={(event) => {
          const next = event.currentTarget.valueAsNumber
          if (Number.isFinite(next) && next !== value) onChange(next)
          else event.currentTarget.value = text
        }} />
    </label>
  )
}
