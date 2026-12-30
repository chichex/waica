import { useId, type ComponentProps } from 'react'

/** A text field that suggests `suggestions` and takes anything typed; a plain one without any. */
export function SuggestedInput({ suggestions, ...input }: ComponentProps<'input'> & { suggestions: readonly string[] }) {
  const id = useId()
  const suggests = suggestions.length > 0
  return (
    <>
      <input type="text" list={suggests ? id : undefined} {...input} />
      {suggests && (
        <datalist id={id}>
          {suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      )}
    </>
  )
}
