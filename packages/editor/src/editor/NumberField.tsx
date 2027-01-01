import { useRef, useState, type FocusEvent, type InputHTMLAttributes, type MouseEvent } from 'react'

type NumberFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange'
> & {
  /** The committed value; '' renders empty (pair with a placeholder). */
  value: number | string
  /**
   * Raw text per keystroke — parse/clamp/commit at the call site. The browser gives '' for a draft that is not a number
   * yet, such as a lone "-"; `badInput` tells it from an emptied field.
   */
  onChange(text: string, badInput: boolean): void
}

/** Select the value on the first click without interfering with the native spinner. */
export function useSelectNumberOnFocus() {
  const focusedAt = useRef(0)
  return {
    onFocus: (event: FocusEvent<HTMLInputElement>): void => {
      focusedAt.current = performance.now()
      event.currentTarget.select()
    },
    onClick: (event: MouseEvent<HTMLInputElement>): void => {
      // A focusing click collapses the selection with its mouseup; re-select without cancelling it.
      if (performance.now() - focusedAt.current < 300) event.currentTarget.select()
    },
  }
}

/**
 * A number input that doesn't fight the keyboard. Controlled number inputs
 * re-render mid-edit, and React skips the DOM write when old and new text
 * are numerically equal — so typing over a committed "0" leaves "044" stuck
 * in the field. Here the raw text wins while focused (blur re-snaps to the
 * committed value), and focusing selects the content so typing replaces it.
 */
export function NumberField({ value, onChange, onBlur, ...rest }: NumberFieldProps) {
  const [text, setText] = useState<string | null>(null)
  const selectOnFocus = useSelectNumberOnFocus()
  return (
    <input
      {...rest}
      {...selectOnFocus}
      type="number"
      value={text ?? value}
      onChange={(e) => {
        setText(e.target.value)
        onChange(e.target.value, e.target.validity.badInput)
      }}
      onBlur={(e) => {
        setText(null)
        onBlur?.(e)
      }}
    />
  )
}
