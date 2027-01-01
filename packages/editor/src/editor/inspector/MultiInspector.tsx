import type { ParamSpec, PrefabJson, SceneComponentJson, SceneEntityJson, SceneSpace } from '@waica/engine'
import { useArchetype, type ArchetypeManifest } from '../../project/archetype'
import { resolveComponents } from '../../scene/ops'
import { collisionParamDiagnostics, type ParamDiagnostic } from '../collision-category-diagnostics'
import { isGroundModel, isGroundNumber, texturePeriodProblem } from '../ground-prop-edits'
import { entityIcon } from '../icons'
import { CommittedNumber } from './CommittedNumber'
import { ANIMATION_KEYS, boundedComponentChange, componentDefaults, componentKeys, componentLabel, hasNoRow } from './component-meta'
import type { InspectorProps } from './inspector-props'
import { PropRow } from './PropRow'
import { isLightShadowFlag, isLightShadowOverride, LightShadowFlagRow } from './light-shadow-overrides'
import {
  UpdateScheduleError,
  UpdateScheduleMeta,
  updateScheduleFor,
  type InspectorUpdateSchedule,
} from './update-schedule'

type OnMultiProp = InspectorProps['onMultiProp']

/** Components whose image is picked one entity at a time (appearance and tileset), never in bulk. */
const PICKS_OWN_TEXTURE = new Set(['Sprite', 'AnimatedSprite', 'Tilemap'])

/** The kinds of param with a row in bulk though their value is a list. */
const BULK_KINDS = new Set<string | undefined>(['string-list', 'models', 'list', 'vector2'])

/** Whether a prop belongs to the animation editor or to a single entity's image picker. */
function hidesInBulk(type: string, key: string, paramKind: string | undefined): boolean {
  if (key === 'texture' && PICKS_OWN_TEXTURE.has(type)) return true
  return (ANIMATION_KEYS.has(key) || key === 'texture') && paramKind !== 'texture'
}

/** Whether two items of a list param are the same: a value, or an object with the same fields all the way down, as a `{ file, boneMap }` of `animationFiles` or a shape of `shapes`. */
function listItemsEqual(left: unknown, right: unknown): boolean {
  if (typeof left !== 'object' || typeof right !== 'object' || !left || !right) return Object.is(left, right)
  const fields = new Map<string, unknown>(Object.entries(right))
  const own = Object.entries(left)
  return own.length === fields.size && own.every(([key, value]) => fields.has(key) && listItemsEqual(value, fields.get(key)))
}

function paramValuesEqual(left: unknown, right: unknown): boolean {
  if (!Array.isArray(left) || !Array.isArray(right)) return Object.is(left, right)
  return (
    left.length === right.length &&
    left.every((value, index) => listItemsEqual(value, right[index]))
  )
}

function multiCollisionDiagnostics(
  componentType: string,
  param: string,
  names: readonly string[],
  values: readonly unknown[],
): ParamDiagnostic[] | undefined {
  let recognized = false
  const result: ParamDiagnostic[] = []
  values.forEach((value, index) => {
    const diagnostics = collisionParamDiagnostics(componentType, param, value)
    if (diagnostics === undefined) return
    recognized = true
    result.push(
      ...diagnostics.map((diagnostic) => ({
        severity: diagnostic.severity,
        message: `${names[index]}: ${diagnostic.message}`,
      })),
    )
  })
  return recognized ? result : undefined
}

/**
 * Looks a shared component type up on every selected entity. Shared types are
 * taken from the first entity and kept only when every entity carries them, so
 * a miss or an empty selection means that invariant broke.
 */
function lookupShared<T, U>(
  items: readonly T[],
  lookup: (item: T) => U | undefined,
  type: string,
): [U, ...U[]] {
  const found = items.map((item) => {
    const value = lookup(item)
    if (value === undefined) throw new Error(`shared component type "${type}" is missing on a selected entity`)
    return value
  })
  const [first, ...rest] = found
  if (first === undefined) throw new Error(`shared component type "${type}" has no selected entity`)
  return [first, ...rest]
}

/** One shared component's primitive props, each written to every selected entity at once. */
interface MultiComponentSectionProps {
  type: string
  comps: [SceneComponentJson, ...SceneComponentJson[]]
  names: string[]
  space: SceneSpace
  archetype: ArchetypeManifest
  onMultiProp: OnMultiProp
}

function MultiComponentSection({ type, comps, names, space, archetype, onMultiProp }: MultiComponentSectionProps) {
  const defaults = componentDefaults(comps[0], archetype)
  const specs = archetype.registry.components[type]?.params ?? {}
  const valueOf = (comp: SceneComponentJson, key: string): unknown =>
    comp.props && Object.hasOwn(comp.props, key) ? comp.props[key] : defaults[key]
  const keys = [...new Set(comps.flatMap((c) => componentKeys(c, archetype)))].filter((key) => {
    if (isLightShadowOverride(type, key) || comps.some((comp) => hasNoRow(comp, key))) return false
    const paramKind = specs[key]?.kind
    if (hidesInBulk(type, key, paramKind)) return false
    if (BULK_KINDS.has(paramKind)) return true
    const sample = comps.map((c) => valueOf(c, key)).find((v) => v !== undefined)
    const kind = typeof sample
    return kind === 'number' || kind === 'boolean' || kind === 'string'
  })
  if (keys.length === 0) return null
  const sceneGround = space === '3d' && comps.every(isGroundModel)
  return (
    <div className="ed-section">
      <header className="ed-sec-head">{componentLabel(type, archetype)}</header>
      {keys.map((key) => {
        const values = comps.map((c) => valueOf(c, key))
        return <MultiPropRow key={`multi.${names.length}.${type}.${key}`} type={type} param={key} values={values}
          spec={bulkSpec(key, specs[key], values)} names={names} sceneGround={sceneGround} onChange={boundedComponentChange(type, key, (value) => onMultiProp(names, type, key, value))} />
      })}
    </div>
  )
}

function bulkSpec(param: string, spec: ParamSpec | undefined, values: unknown[]): ParamSpec | undefined {
  return values.every((value) => paramValuesEqual(value, values[0])) ? spec : { ...spec, label: `${spec?.label ?? param} (mixed)` }
}

function MultiPropRow({ type, param, values, spec, names, sceneGround, onChange }: {
  type: string; param: string; values: unknown[]; spec?: ParamSpec; names: string[]
  sceneGround: boolean; onChange: (value: unknown) => void
}) {
  const value = values[0] === undefined ? 0 : values[0]
  if (sceneGround && isGroundNumber(param)) {
    return <CommittedNumber key={JSON.stringify(names)} name={<span>{spec?.label ?? param}</span>} value={value} step={0.1}
      validate={param === 'texturePeriod' ? texturePeriodProblem : undefined} onChange={onChange} />
  }
  const Row = isLightShadowFlag(type, param) ? LightShadowFlagRow : PropRow
  return <Row label={param} spec={spec} value={value} diagnostics={multiCollisionDiagnostics(type, param, names, values)} onChange={onChange} />
}

/**
 * Batch editor for the multi-selection: components every selected entity
 * carries, with their primitive props editable in one stroke. Uniform values
 * show as-is; mixed ones show the first entity's value marked "(mixed)".
 * Committing a row writes the value to every selected entity.
 */
function MultiPropsSection({
  entities,
  prefabs,
  space,
  onMultiProp,
}: {
  entities: SceneEntityJson[]
  prefabs: Record<string, PrefabJson>
  space: SceneSpace
  onMultiProp: OnMultiProp
}) {
  const archetype = useArchetype()
  const names = entities.map((e) => e.name)
  const resolved = entities.map((e) => resolveComponents(e, prefabs))
  const sharedTypes = (resolved[0] ?? [])
    .map((c) => c.type)
    .filter(
      (type) =>
        type !== 'StateMachine' && resolved.every((comps) => comps.some((c) => c.type === type)),
    )
  return (
    <>
      {sharedTypes.map((type) => (
        <MultiComponentSection
          key={type}
          type={type}
          comps={lookupShared(resolved, (list) => list.find((c) => c.type === type), type)}
          names={names}
          space={space}
          archetype={archetype}
          onMultiProp={onMultiProp}
        />
      ))}
    </>
  )
}

/** Shared components' update positions: concrete when every entity agrees, else "varies". */
function SharedUpdatePositions({
  types,
  schedules,
  archetype,
}: {
  types: string[]
  schedules: Array<Extract<InspectorUpdateSchedule, { ok: true }>>
  archetype: ArchetypeManifest
}) {
  return (
    <div className="ed-section ed-update-multi">
      <header className="ed-sec-head">Update schedule</header>
      {types.map((type) => {
        const annotations = lookupShared(schedules, (schedule) => schedule.annotations.get(type), type)
        const position = annotations.every(({ position }) => position === annotations[0].position)
          ? annotations[0].position
          : 'varies'
        const after = annotations.every(
          ({ after }) => after.join('\0') === annotations[0].after.join('\0'),
        )
          ? annotations[0].after
          : []
        return (
          <div className="ed-comp" key={type}>
            <header className="ed-comp-head">
              <span>{componentLabel(type, archetype)}</span>
              <UpdateScheduleMeta position={position} after={after} />
            </header>
          </div>
        )
      })}
    </div>
  )
}

function MultiUpdateScheduleSection({
  entities,
  prefabs,
}: {
  entities: readonly SceneEntityJson[]
  prefabs: Record<string, PrefabJson>
}) {
  const archetype = useArchetype()
  const resolved = entities.map((entity) => resolveComponents(entity, prefabs))
  const schedules = entities.map((entity, index) =>
    updateScheduleFor(entity.name, resolved[index] ?? [], archetype.registry.components),
  )
  const invalid = schedules.filter(
    (schedule): schedule is Extract<InspectorUpdateSchedule, { ok: false }> => !schedule.ok,
  )
  if (invalid.length > 0) {
    return (
      <div className="ed-section ed-update-multi">
        <header className="ed-sec-head">Update schedule</header>
        {invalid.map((schedule) => (
          <UpdateScheduleError key={schedule.message} schedule={schedule} />
        ))}
      </div>
    )
  }
  const valid = schedules as Array<Extract<InspectorUpdateSchedule, { ok: true }>>
  const sharedTypes = [...new Set((resolved[0] ?? []).map((component) => component.type))].filter(
    (type) => valid.every((schedule) => schedule.annotations.has(type)),
  )
  if (sharedTypes.length === 0) return null
  return <SharedUpdatePositions types={sharedTypes} schedules={valid} archetype={archetype} />
}

/** The multi-selection: who is selected, how to act on the group, and its shared props. */
export function MultiInspector({
  entities,
  prefabs,
  space,
  onMultiProp,
}: {
  entities: SceneEntityJson[]
  prefabs: Record<string, PrefabJson>
  space: SceneSpace
  onMultiProp: OnMultiProp
}) {
  const archetype = useArchetype()
  return (
    <div className="ed-pad">
      <div className="ed-ins-multi">
        {entities.map((entity) => (
          <div key={entity.name} className="ed-ins-multi-row">
            <span className="ed-x-ico">{entityIcon(entity, prefabs, archetype)}</span>
            {entity.name}
          </div>
        ))}
      </div>
      <div className="ed-hint">
        drag any of them in the viewport to move the group · Shift-click adds or removes one
        · ⌘/Ctrl+D duplicates · Delete removes — or right-click a selected row
      </div>
      <MultiUpdateScheduleSection entities={entities} prefabs={prefabs} />
      <MultiPropsSection entities={entities} prefabs={prefabs} space={space} onMultiProp={onMultiProp} />
    </div>
  )
}
