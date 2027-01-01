import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react'

export function colorInputValue(value: unknown, fallback = '#808080'): string {
  if (typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)) return value.toLowerCase()
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff) return `#${value.toString(16).padStart(6, '0')}`
  return fallback
}

/** Native input events preview the swatch; native change confirms the author's choice. */
export function CommittedColor({ name, value, onCommit }: { name: ReactNode; value: string; onCommit: (color: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const commit = useEffectEvent((color: string) => { if (color !== value) onCommit(color) })
  useLayoutEffect(() => {
    const control = input.current
    if (!control) return
    control.value = value
    const change = (): void => commit(control.value)
    control.addEventListener('change', change)
    return () => control.removeEventListener('change', change)
  }, [value])
  return <label className="ed-row">{name}<input type="color" ref={input} defaultValue={value} /></label>
}
