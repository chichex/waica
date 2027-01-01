import type { ParamSpec, SceneComponentJson } from '@waica/engine'
import { useArchetype } from '../../project/archetype'
import { collisionParamDiagnostics } from '../collision-category-diagnostics'
import { AnimatorBlendsRow } from './animator-blend-rows'
import type { ComponentPropPatch } from './animator-blends-edit'
import { AnimatorClipPreviewRow } from './animator-clip-preview'
import { AnimatorClipOverridesRow, AnimatorInitialClipRow, AnimatorRootBoneRow } from './animator-clip-rows'
import { AnimatorLayersRow } from './animator-layer-rows'
import { boundedComponentChange, componentDefaults, componentKeys, componentLabel, hasNoRow } from './component-meta'
import { isLightShadowFlag, isLightShadowOverride, LightShadowFlagRow, LightShadowOverrides } from './light-shadow-overrides'
import { OverridableName, PropRow } from './PropRow'
import { ComponentUpdateSchedule } from './update-schedule'

/** Callbacks a component's prop rows fire, keyed by prop name. */
export interface ComponentPropHandlers {
  onProp: (key: string, value: unknown) => void
  onPatchProps?: (patches: readonly ComponentPropPatch[]) => void
  onReset?: (key: string) => void
  onApply?: (key: string) => void
}

/** The Animator's additional custom rows and labels, shown even with none set (issue #173 CA-6). */
const ANIMATOR_ROW_LABELS: Readonly<Record<string, string>> = { clips: 'Clip overrides', blends: 'Blends', layers: 'Layers', rootBone: 'Root motion bone' }
/** Every prop of the Animator with a row of its own: those and its initial clip. */
const ANIMATOR_ROWS = new Set(['initialClip', ...Object.keys(ANIMATOR_ROW_LABELS)])

/** One of the Animator's own rows (issue #173 CA-5, CA-6; issue 205 CA-19): its initial clip (with the clip preview, issue #297), clip overrides, blends or layers (issue #460). */
function AnimatorRow({
  propKey,
  value,
  spec,
  overridden,
  onChange,
  onPatchProps,
  onReset,
  onApply,
}: {
  propKey: string
  value: unknown
  spec: ParamSpec | undefined
  overridden: boolean
  onChange: (next: unknown) => void
  onPatchProps?: (patches: readonly ComponentPropPatch[]) => void
  onReset?: () => void
  onApply?: () => void
}) {
  const label = ANIMATOR_ROW_LABELS[propKey] ?? spec?.label ?? propKey
  const name = <OverridableName label={label} overridden={overridden} onReset={onReset} onApply={onApply} />
  if (propKey === 'blends') return <AnimatorBlendsRow name={name} value={value} onChange={onChange} onPatchProps={onPatchProps} />
  if (propKey === 'layers') return <AnimatorLayersRow name={name} value={value} onChange={onChange} />
  if (propKey === 'clips') return <AnimatorClipOverridesRow name={name} value={value} onChange={onChange} />
  if (propKey === 'rootBone') return <AnimatorRootBoneRow name={name} value={value} onChange={onChange} />
  return (
    <>
      <AnimatorInitialClipRow name={name} value={value} onChange={onChange} />
      <AnimatorClipPreviewRow />
    </>
  )
}

/** One prop's row: the Animator's own rows, a light's shadow flag, else the generic PropRow. */
function ComponentRow({
  comp,
  propKey,
  value,
  spec,
  overridden,
  onProp,
  onPatchProps,
  onReset,
  onApply,
}: ComponentPropHandlers & {
  comp: SceneComponentJson
  propKey: string
  value: unknown
  spec: ParamSpec | undefined
  overridden: boolean
}) {
  const reset = onReset && (() => onReset(propKey))
  const apply = onApply && (() => onApply(propKey))
  const change = boundedComponentChange(comp.type, propKey, (next) => onProp(propKey, next))
  if (comp.type === 'Animator' && ANIMATOR_ROWS.has(propKey)) {
    return <AnimatorRow propKey={propKey} value={value} spec={spec} overridden={overridden} onChange={change} onPatchProps={onPatchProps} onReset={reset} onApply={apply} />
  }
  const Row = isLightShadowFlag(comp.type, propKey) ? LightShadowFlagRow : PropRow
  return (
    <Row
      label={propKey}
      spec={spec}
      movingPlatformPath={comp.type === 'MovingPlatform' && propKey === 'path'}
      value={value}
      diagnostics={collisionParamDiagnostics(comp.type, propKey, value)}
      overridden={overridden}
      onChange={change}
      onReset={reset}
      onApply={apply}
    />
  )
}

function componentRowValue(comp: SceneComponentJson, defaults: Record<string, unknown>, key: string): unknown {
  if (comp.props && Object.hasOwn(comp.props, key)) return comp.props[key]
  // A platform path's omitted value gets its dimensional default in the row.
  if (comp.type === 'MovingPlatform' && key === 'path') return undefined
  return defaults[key] === undefined ? 0 : defaults[key]
}

export function ComponentRows({
  id,
  comp,
  keys,
  overridden,
  ...handlers
}: ComponentPropHandlers & {
  /** Key prefix so React inputs reset when the owner changes. */
  id: string
  comp: SceneComponentJson
  keys: string[]
  overridden?: Set<string>
}) {
  const archetype = useArchetype()
  const defaults = componentDefaults(comp, archetype)
  const specs: Record<string, ParamSpec | undefined> = archetype.registry.components[comp.type]?.params ?? {}
  const shadowKeys = keys.filter((key) => isLightShadowOverride(comp.type, key))
  return (
    <>
      {keys.filter((key) => !isLightShadowOverride(comp.type, key)).map((key) => (
        <ComponentRow
          key={`${id}.${comp.type}.${key}`}
          comp={comp}
          propKey={key}
          value={componentRowValue(comp, defaults, key)}
          spec={specs[key]}
          overridden={overridden?.has(key) ?? false}
          {...handlers}
        />
      ))}
      {shadowKeys.length > 0 && (
        <LightShadowOverrides key={`${id}.${comp.type}.shadows`} comp={comp} names={shadowKeys} overridden={overridden} {...handlers} />
      )}
    </>
  )
}

interface ComponentCardProps extends ComponentPropHandlers {
  id: string
  viewEdit?: { active: boolean; toggle: () => void }
  comp: SceneComponentJson
  overridden?: Set<string>
  /** Absent = locked (prefab-owned behaviours, the ui chassis widget). */
  onRemove?: () => void
}

export function ComponentCard({ onRemove, viewEdit, ...rowProps }: ComponentCardProps) {
  const archetype = useArchetype()
  const { comp } = rowProps
  const keys = componentKeys(comp, archetype).filter((key) => !hasNoRow(comp, key))
  const rows = comp.type === 'Animator' ? [...new Set([...keys, ...Object.keys(ANIMATOR_ROW_LABELS)])] : keys
  return (
    <div className="ed-comp">
      <header
        className="ed-comp-head"
        title={onRemove ? undefined : 'defined by the prefab — edit the prefab to change it'}
      >
        <span>{componentLabel(comp.type, archetype)}</span>
        <ComponentUpdateSchedule type={comp.type} />
        {viewEdit && (
          <button type="button" className={viewEdit.active ? 'ed-mini is-active' : 'ed-mini'} aria-pressed={viewEdit.active} onClick={viewEdit.toggle}>
            Edit in view
          </button>
        )}
        {onRemove && (
          <button className="ed-mini" title="Remove component" onClick={onRemove}>
            ✕
          </button>
        )}
      </header>
      {keys.length === 0 && <div className="ed-hint">no parameters</div>}
      <ComponentRows {...rowProps} keys={rows} />
    </div>
  )
}
