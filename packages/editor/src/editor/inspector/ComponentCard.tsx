import type { ParamSpec, SceneComponentJson } from '@waica/engine'
import { useArchetype } from '../../project/archetype'
import { collisionParamDiagnostics } from '../collision-category-diagnostics'
import { isGroundMaterialKey } from '../ground-prop-edits'
import { AnimatorBlendsRow } from './animator-blend-rows'
import type { ComponentPropPatch } from './animator-blends-edit'
import { AnimatorClipPreviewRow } from './animator-clip-preview'
import { AnimatorClipOverridesRow, AnimatorInitialClipRow, AnimatorRootBoneRow } from './animator-clip-rows'
import { AnimatorLayersRow } from './animator-layer-rows'
import { CommittedColor, colorInputValue } from './CommittedColor'
import { CommittedNumber } from './CommittedNumber'
import { componentDefaults, componentKeys, componentLabel, hasNoRow } from './component-meta'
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

interface ComponentRowProps extends ComponentPropHandlers {
  comp: SceneComponentJson
  propKey: string
  value: unknown
  spec: ParamSpec | undefined
  overridden: boolean
  sceneGround?: boolean
}

function ComponentRow({ comp, propKey, value, spec, overridden, sceneGround, onProp, onReset, onApply, ...props }: ComponentRowProps) {
  const reset = onReset && (() => onReset(propKey))
  const change = (next: unknown): void => onProp(propKey, next)
  const row = { ...props, comp, propKey, value, spec, overridden, onChange: change, onReset: reset }
  if (sceneGround && isGroundMaterialKey(comp, propKey)) return <SceneGroundMaterialRow {...row} />
  return <ParamRow {...row} onApply={onApply && (() => onApply(propKey))} />
}

type ParamRowProps = Omit<ComponentRowProps, 'onProp' | 'onReset' | 'onApply' | 'sceneGround'> & {
  onChange: (value: unknown) => void
  onReset?: () => void
  onApply?: () => void
}

function SceneGroundMaterialRow(props: Omit<ParamRowProps, 'onApply'>) {
  const { propKey, spec, overridden, onReset, value, onChange } = props
  const name = <OverridableName label={spec?.label ?? propKey} overridden={overridden} onReset={onReset} />
  if (propKey === 'color') return <CommittedColor name={name} value={colorInputValue(value, '#ffffff')} onCommit={(hex) => onChange(Number.parseInt(hex.slice(1), 16))} />
  if (propKey === 'texturePeriod') return <CommittedNumber name={name} value={value} step={0.1} onChange={onChange} />
  return <ParamRow {...props} />
}

/** The Animator's own rows, a light's shadow flag, or a generic prop. */
function ParamRow({ comp, propKey, value, spec, overridden, onChange, onPatchProps, onReset, onApply }: ParamRowProps) {
  if (comp.type === 'Animator' && ANIMATOR_ROWS.has(propKey)) {
    return <AnimatorRow propKey={propKey} value={value} spec={spec} overridden={overridden} onChange={onChange} onPatchProps={onPatchProps} onReset={onReset} onApply={onApply} />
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
      onChange={onChange}
      onReset={onReset}
      onApply={onApply}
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
  sceneGround?: boolean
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
  comp: SceneComponentJson
  sceneGround?: boolean
  overridden?: Set<string>
  /** Absent = locked (prefab-owned behaviours, the ui chassis widget). */
  onRemove?: () => void
}

export function ComponentCard({ onRemove, ...rowProps }: ComponentCardProps) {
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
