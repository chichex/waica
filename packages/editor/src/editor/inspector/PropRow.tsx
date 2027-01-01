import { useContext, useId } from 'react'
import type { ParamSpec } from '@waica/engine'
import type { ParamDiagnostic } from '../collision-category-diagnostics'
import { NumberField } from '../NumberField'
import { availableRefTargets, type RefTarget } from '../ref-targets'
import { ParamDiagnosticMessages, StringListField } from '../StringListField'
import { ModelListParamRow, ModelParamRow, OptionalTextParamRow, TextureParamRow, VectorListParamRow, VectorParamRow } from './param-kind-rows'
import { usePlatformPathRow } from './platform-path-space'
import { ParamListRow } from './ParamListRow'
import { RefRow } from './RefRow'
import { RefTargetsContext } from './ref-targets-context'
import { BooleanParamRow } from './BooleanParamRow'

/**
 * A row's name plus, while the prop is overridden on this instance, the
 * override dot and the buttons that reset it or apply it to the prefab.
 */
export function OverridableName({
  label,
  overridden,
  onReset,
  onApply,
}: {
  label: React.ReactNode
  overridden: boolean
  onReset?: () => void
  onApply?: () => void
}) {
  // Rows are <label>s: stop clicks on these buttons from activating the input.
  const press = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    fn()
  }
  return (
    <span>
      {label}
      {overridden && <i className="ed-dot" title="overridden on this instance" />}
      {overridden && onReset && (
        <button className="ed-reset" title="Reset to the prefab's value" onClick={press(onReset)}>
          ↺
        </button>
      )}
      {overridden && onApply && (
        <button
          className="ed-reset ed-apply"
          title="Apply to the prefab — every instance gets this value"
          onClick={press(onApply)}
        >
          ⤒
        </button>
      )}
    </span>
  )
}

export function RoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="ed-row">
      <span>{label}</span>
      <span className="ed-ro">{value}</span>
    </div>
  )
}

interface ValueRowProps<T> {
  name: React.ReactNode
  value: T
  onChange: (value: unknown) => void
}

/** A param with value-specific authoring diagnostics: free text plus its messages. */
function DiagnosedTextRow({
  param,
  name,
  value,
  diagnostics,
  onChange,
}: ValueRowProps<unknown> & { param: string; diagnostics: readonly ParamDiagnostic[] }) {
  const diagnosticId = `${useId().replaceAll(':', '')}-${param}-diagnostics`
  const invalid = diagnostics.some((diagnostic) => diagnostic.severity === 'error')
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))
  return (
    <div className="ed-param-block" data-param={param}>
      <label className="ed-row">
        {name}
        <input
          type="text"
          value={text}
          aria-invalid={invalid || undefined}
          aria-describedby={diagnostics.length > 0 ? diagnosticId : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <ParamDiagnosticMessages diagnostics={diagnostics} id={diagnosticId} />
    </div>
  )
}

function ParamValueRow(props: ValueRowProps<unknown> & {
  label: string; spec?: ParamSpec; referenceTargets?: RefTarget[]; diagnostics?: readonly ParamDiagnostic[]
}) {
  if (typeof props.value === 'boolean' && props.spec?.kind !== 'optional-text') return <BooleanParamRow {...props} value={props.value} />
  return props.diagnostics !== undefined
    ? <DiagnosedTextRow {...props} param={props.label} diagnostics={props.diagnostics} />
    : <ValueRow {...props} />
}

function ColorRow({ name, value, onChange }: ValueRowProps<number>) {
  const normalized = Math.max(0, Math.min(0xffffff, Math.round(value)))
  const hex = `#${normalized.toString(16).padStart(6, '0')}`
  return (
    <label className="ed-row">
      {name}
      <input
        type="color"
        value={hex}
        onChange={(event) => onChange(parseInt(event.target.value.slice(1), 16))}
      />
    </label>
  )
}

/** A number param: a color picker for `color`, a slider when ranged, else a plain field. */
function NumberRow({
  label,
  inputLabel,
  name,
  value,
  spec,
  onChange,
}: ValueRowProps<number> & { label: string; inputLabel: string; spec?: ParamSpec }) {
  const inputId = useId()
  if (spec?.kind === 'color' || label === 'color') return <ColorRow name={name} value={value} onChange={onChange} />
  if (spec?.min !== undefined && spec?.max !== undefined) {
    return (
      <label className="ed-row ed-row-slider">
        {name}
        <input
          type="range"
          min={spec.min}
          max={spec.max}
          step={spec.step ?? 0.1}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <NumberField step={spec.step ?? 0.1} value={value} onChange={(t) => onChange(Number(t))} />
      </label>
    )
  }
  return (
    <label className="ed-row" htmlFor={inputId}>
      {name}
      <NumberField id={inputId} aria-label={inputLabel} step={0.1} value={value} onChange={(t) => onChange(Number(t))} />
    </label>
  )
}

/** A string param: a select over declared options, a typed-reference picker, else free text. */
function StringRow({
  name,
  value,
  spec,
  referenceTargets,
  onChange,
}: ValueRowProps<string> & { spec?: ParamSpec; referenceTargets?: RefTarget[] }) {
  if (spec?.options) {
    return (
      <label className="ed-row">
        {name}
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {spec.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    )
  }
  if (referenceTargets) {
    return (
      <RefRow
        name={name}
        value={value}
        refKind={spec?.ref}
        targets={referenceTargets}
        onChange={onChange}
      />
    )
  }
  return (
    <label className="ed-row">
      {name}
      <input type="text" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

type KindRowProps = ValueRowProps<unknown> & { label: string; spec: ParamSpec }

/** The controls a param's declared `kind` asks for; `color` and `string-list` are drawn by the value's own type. */
const KIND_ROWS: Partial<Record<NonNullable<ParamSpec['kind']>, (props: KindRowProps) => React.ReactNode>> = {
  vector2: ({ label, name, value, onChange, spec }) => (
    <VectorParamRow label={spec.label ?? label} name={name} value={value} axes={['x', 'y']} onChange={onChange} />
  ),
  vector3: ({ label, name, value, onChange, spec }) => (
    <VectorParamRow label={spec.label ?? label} name={name} value={value} axes={['x', 'y', 'z']} min={spec.min} onChange={onChange} />
  ),
  'vector2-list': ({ label, name, value, onChange, spec }) => (
    <VectorListParamRow label={spec.label ?? label} name={name} value={value} onChange={onChange} />
  ),
  'optional-text': (props) => <OptionalTextParamRow {...props} />,
  texture: ({ name, value, onChange }) => <TextureParamRow name={name} value={value} onChange={onChange} />,
  model: ({ name, value, onChange }) => <ModelParamRow name={name} value={value} onChange={onChange} />,
  models: ({ label, name, value, onChange, spec }) => (
    <ModelListParamRow label={spec.label ?? label} name={name} value={value} onChange={onChange} />
  ),
  list: ({ label, name, value, onChange, spec }) =>
    spec.item && <ParamListRow param={label} label={spec.label ?? label} name={name} value={value} item={spec.item} Field={PropRow} onChange={onChange} />,
}

/** The specialised control a param's declared `kind` asks for, or null for a plain value. */
function kindRow(props: ValueRowProps<unknown> & { label: string; spec?: ParamSpec }): React.ReactNode {
  const { spec } = props
  const render = spec?.kind ? KIND_ROWS[spec.kind] : undefined
  return spec && render ? render({ ...props, spec }) : null
}

/** Dispatches a plain param to the control its value's type calls for. */
function ValueRow({
  label,
  name,
  value,
  spec,
  referenceTargets,
  onChange,
}: ValueRowProps<unknown> & { label: string; spec?: ParamSpec; referenceTargets?: RefTarget[] }) {
  const byKind = kindRow({ label, name, value, spec, onChange })
  if (byKind) return byKind
  if (typeof value === 'number') {
    return <NumberRow label={label} inputLabel={spec?.label ?? label} name={name} value={value} spec={spec} onChange={onChange} />
  }
  if (typeof value === 'string') {
    return (
      <StringRow
        name={name}
        value={value}
        spec={spec}
        referenceTargets={referenceTargets}
        onChange={onChange}
      />
    )
  }
  return (
    <div className="ed-row">
      {name}
      <code className="ed-obj">{'{…}'}</code>
    </div>
  )
}

interface PropRowProps {
  /** The raw prop key; shown as-is unless the spec declares a friendly label. */
  label: string
  value: unknown
  /** Inspector metadata declared by the component class (label, range). */
  spec?: ParamSpec
  /** A MovingPlatform path takes its arity from the scene, not the generic param kind. */
  movingPlatformPath?: boolean
  /** Instance override on top of the prefab value: marked with a dot. */
  overridden?: boolean
  onChange: (value: unknown) => void
  /** Clears the override (shown only while overridden). */
  onReset?: () => void
  /** Pushes the override into the prefab (shown only while overridden). */
  onApply?: () => void
  /** Present for params with value-specific authoring diagnostics. */
  diagnostics?: readonly ParamDiagnostic[]
}

function useReferenceTargets(spec: ParamSpec | undefined): RefTarget[] | undefined {
  const { project, entity } = useContext(RefTargetsContext)
  return spec?.ref && spec.options === undefined ? availableRefTargets(project, spec.ref, entity) : undefined
}

export function PropRow({
  label,
  value,
  spec,
  movingPlatformPath,
  overridden = false,
  onChange,
  onReset,
  onApply,
  diagnostics,
}: PropRowProps) {
  const path = usePlatformPathRow(value)
  const referenceTargets = useReferenceTargets(spec)
  const name = (
    <OverridableName
      label={spec?.label ?? label}
      overridden={overridden}
      onReset={onReset}
      onApply={onApply}
    />
  )
  if (movingPlatformPath) {
    return <VectorListParamRow label={spec?.label ?? label} name={name} {...path} onChange={onChange} />
  }
  if (spec?.kind === 'string-list') {
    return (
      <StringListField
        param={label}
        name={name}
        value={value}
        diagnostics={diagnostics}
        onChange={onChange}
      />
    )
  }
  return (
    <ParamValueRow
      label={label}
      name={name}
      value={value}
      spec={spec}
      referenceTargets={referenceTargets}
      diagnostics={diagnostics}
      onChange={onChange}
    />
  )
}
