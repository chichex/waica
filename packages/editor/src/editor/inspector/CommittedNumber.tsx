import { useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useSelectNumberOnFocus } from '../NumberField'

interface CommittedNumberProps {
  name: ReactNode
  value: unknown
  placeholder?: string
  step?: number
  validate?: (next: number) => string | undefined
  onChange: (number: number) => void
}

const numberText = (value: unknown): string => typeof value === 'number' ? String(value) : ''

type NumberEdit = Pick<CommittedNumberProps, 'value' | 'validate' | 'onChange'>

function useNumberCommit({ value, validate, onChange }: NumberEdit) {
  const input = useRef<HTMLInputElement>(null)
  const committed = useRef(value)
  const [problem, setProblem] = useState<string>()
  const confirm = (control: HTMLInputElement): void => {
    const next = control.valueAsNumber
    if (!Number.isFinite(next)) {
      control.value = numberText(committed.current)
      return
    }
    if (next === committed.current) return
    const message = validate?.(next)
    setProblem(message)
    if (message) {
      control.value = numberText(committed.current)
      return
    }
    committed.current = next
    onChange(next)
  }
  const onNativeChange = useEffectEvent(confirm)
  useLayoutEffect(() => {
    const control = input.current
    if (!control) return
    // Unlike React onChange, native change confirms each spinner step and not each typed digit.
    const change = (): void => onNativeChange(control)
    control.addEventListener('change', change)
    return () => control.removeEventListener('change', change)
  }, [])
  useLayoutEffect(() => {
    committed.current = value
    const text = numberText(value)
    if (input.current && input.current.value !== text) input.current.value = text
  }, [value])
  return { input, confirm, problem, clearProblem: () => setProblem(undefined) }
}

/** One confirmed edit per spinner step, Enter or blur, not per typed digit. */
export function CommittedNumber({ name, placeholder, step, ...edit }: CommittedNumberProps) {
  const { input, confirm, problem, clearProblem } = useNumberCommit(edit)
  const selectOnFocus = useSelectNumberOnFocus()
  const problemId = useId()
  return (
    <>
      <label className="ed-row">
        {name}
        <input {...selectOnFocus} ref={input} type="number" step={step ?? 'any'} placeholder={placeholder}
          aria-invalid={problem ? true : undefined} aria-describedby={problem ? problemId : undefined}
          onInput={clearProblem}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
          onBlur={(event) => confirm(event.currentTarget)} />
      </label>
      {problem && <div className="ed-hint" id={problemId} role="alert">{problem}</div>}
    </>
  )
}
