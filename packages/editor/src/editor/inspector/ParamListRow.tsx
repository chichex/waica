import type { ListItemSpec, ParamSpec } from '@waica/engine'
import { isJsonObject } from '../../json-object'
import { isUnusedItemSize } from './component-meta'

/** The row of one field, `PropRow`: a prop, since `PropRow` draws this list. */
type FieldRow = React.ComponentType<{ label: string; value: unknown; spec: ParamSpec; onChange: (value: unknown) => void }>

/** One item: its place in the list, as `validate_project` and the runtime name it, and a row per field, with the value of a new item where it has none. */
function ItemRows({ place, value, item, Field, onChange, onRemove }: {
  place: string
  value: unknown
  item: ListItemSpec
  Field: FieldRow
  onChange: (value: unknown) => void
  onRemove: () => void
}) {
  const written = isJsonObject(value) ? value : {}
  const shown: Record<string, unknown> = { ...item.value, ...written }
  return (
    <div className="ed-param-block" role="group" aria-label={place}>
      <div className="ed-row">
        <span>{place}</span>
        <button className="ed-mini" type="button" aria-label={`Remove ${place}`} onClick={onRemove}>
          ✕
        </button>
      </div>
      {Object.entries(item.params).filter(([key]) => !isUnusedItemSize(item, shown.shape, key)).map(([key, spec]) => (
        <Field key={key} label={key} spec={spec} value={shown[key]} onChange={(next) => onChange({ ...written, [key]: next })} />
      ))}
    </div>
  )
}

/**
 * A `kind: 'list'` param (Collider.shapes): the rows of each item, with a
 * button that removes it, and one that adds a new item at the end. Every change
 * writes the whole list, the other items as they are.
 */
export function ParamListRow({ param, label, name, value, item, Field, onChange }: {
  /** The raw prop key, which each item's place starts with: `shapes[0]`. */
  param: string
  label: string
  name: React.ReactNode
  value: unknown
  item: ListItemSpec
  Field: FieldRow
  onChange: (value: unknown) => void
}) {
  const items: unknown[] = Array.isArray(value) ? value : []
  return (
    <div className="ed-param-block" role="group" aria-label={label}>
      <div className="ed-row">
        {name}
        <button className="ed-mini" type="button" aria-label={`Add to ${label}`} onClick={() => onChange([...items, structuredClone(item.value)])}>
          + add
        </button>
      </div>
      {items.map((each, index) => (
        <ItemRows
          key={index}
          place={`${param}[${index}]`}
          value={each}
          item={item}
          Field={Field}
          onChange={(next) => onChange(items.map((other, at) => (at === index ? next : other)))}
          onRemove={() => onChange(items.filter((_, at) => at !== index))}
        />
      ))}
    </div>
  )
}
