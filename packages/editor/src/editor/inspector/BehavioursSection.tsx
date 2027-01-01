import { useState } from 'react'
import { roleDefinition, type SceneComponentJson, type SceneSpace } from '@waica/engine'
import { useArchetype } from '../../project/archetype'
import { behaviourTypesIn } from '../../project/chassis'
import { machineProps, type MachineProps } from '../../project/states'
import { isViewEditableComponent } from '../component-edit-mode'
import { StateMachineCard } from '../StateMachinePanel'
import type { ComponentPropPatch } from './animator-blends-edit'
import { isGroundModel } from '../ground-prop-edits'
import { ComponentCard, type PropProblem } from './ComponentCard'
import { OverridableName } from './PropRow'
import { componentLabel } from './component-meta'
import type { InspectorProps } from './inspector-props'
import { ComponentUpdateSchedule } from './update-schedule'

/** Context the Role card needs beyond the generic behaviour plumbing. */
export interface MachineCardContext {
  /** The sprite's clip names, or null when they live in a glb the editor does not parse. */
  clips: readonly string[] | null
  stateFiles: string[]
  roleFiles: string[]
  onPatch: (patch: Partial<MachineProps>) => void
  onCreateRoleFile: (role: string) => void
  onEditState: (state: string) => void
}

interface BehavioursSectionProps {
  id: string
  comps: SceneComponentJson[]
  present: Set<string>
  /** The space of the scene the components run in: the picker hides the other space's. */
  space: SceneSpace
  canRemove: (comp: SceneComponentJson) => boolean
  machine?: MachineCardContext
  viewEdit?: InspectorProps['viewEdit']
  /** Playability gap (e.g. logic without its driver), shown above the cards. */
  warning?: string
  overriddenFor?: (type: string) => Set<string> | undefined
  /** What the game refuses in a prop of that component as it is written. */
  problemFor?: (type: string) => PropProblem | undefined
  onProp: (type: string, key: string, value: unknown) => void
  onPatchProps?: (patches: readonly ComponentPropPatch[]) => void
  onRemove: (type: string) => void
  onAdd: (type: string) => void
  onReset?: (type: string, key: string) => void
  onApply?: (type: string, key: string) => void
}

type BehaviourCardProps = Omit<
  BehavioursSectionProps,
  'comps' | 'present' | 'machine' | 'warning' | 'onAdd'
> & { comp: SceneComponentJson }

/** One behaviour's card, wired to the section's per-type callbacks. */
function BehaviourCard({
  id,
  comp,
  space,
  canRemove,
  overriddenFor,
  problemFor,
  viewEdit,
  onProp,
  onPatchProps,
  onRemove,
  onReset,
  onApply,
}: BehaviourCardProps) {
  const { type } = comp
  const edit = viewEdit && isViewEditableComponent(type)
    ? { active: viewEdit.active === type, toggle: () => viewEdit.toggle(type) }
    : undefined
  return (
    <ComponentCard
      id={id}
      comp={comp}
      sceneGround={space === '3d' && onApply !== undefined && isGroundModel(comp)}
      viewEdit={edit}
      overridden={overriddenFor?.(comp.type)}
      problem={problemFor?.(comp.type)}
      onProp={(key, value) => onProp(comp.type, key, value)}
      onPatchProps={onPatchProps}
      onRemove={canRemove(comp) ? () => onRemove(comp.type) : undefined}
      onReset={onReset && ((key) => onReset(comp.type, key))}
      onApply={onApply && ((key) => onApply(comp.type, key))}
    />
  )
}

/**
 * The Role card with the role's driver nested under it — one visible
 * package — instead of as a sibling card the user must mentally connect.
 */
function RolePackage({
  machine,
  driver,
  ...card
}: BehaviourCardProps & { machine: MachineCardContext; driver: SceneComponentJson | undefined }) {
  const { comp, canRemove, overriddenFor, onRemove, onReset, onApply } = card
  const statesOverridden = overriddenFor?.('StateMachine')?.has('states') ?? false
  return (
    <div className="ed-role-pack">
      <StateMachineCard
        comp={comp}
        clips={machine.clips}
        stateFiles={machine.stateFiles}
        roleFiles={machine.roleFiles}
        onPatch={machine.onPatch}
        onCreateRoleFile={machine.onCreateRoleFile}
        onEditState={machine.onEditState}
        onRemove={canRemove(comp) ? () => onRemove(comp.type) : undefined}
        updateSchedule={<ComponentUpdateSchedule type={comp.type} />}
        statesHeader={
          statesOverridden ? (
            <div className="ed-row">
              <OverridableName
                label="states"
                overridden
                onReset={onReset && (() => onReset('StateMachine', 'states'))}
                onApply={onApply && (() => onApply('StateMachine', 'states'))}
              />
            </div>
          ) : undefined
        }
      />
      {driver && (
        <div className="ed-role-driver">
          <BehaviourCard {...card} comp={driver} />
        </div>
      )}
    </div>
  )
}

/** The role's driver component, when the machine's role declares one and it is present. */
function roleDriver(
  comps: readonly SceneComponentJson[],
  machine: MachineCardContext | undefined,
): SceneComponentJson | undefined {
  const machineComp = machine ? comps.find((c) => c.type === 'StateMachine') : undefined
  const driverType = machineComp ? roleDefinition(machineProps(machineComp).role)?.driver : undefined
  return driverType ? comps.find((c) => c.type === driverType) : undefined
}

export function BehavioursSection({
  comps,
  present,
  space,
  machine,
  warning,
  onAdd,
  ...card
}: BehavioursSectionProps) {
  const driverComp = roleDriver(comps, machine)
  return (
    <div className="ed-section">
      <header className="ed-sec-head">Behaviours</header>
      {warning && <div className="ed-warn-card">⚠ {warning}</div>}
      {comps.length === 0 && <div className="ed-hint">no behaviours yet</div>}
      {comps.map((comp) => {
        if (comp === driverComp) return null
        if (comp.type === 'StateMachine' && machine) {
          return (
            <RolePackage key={comp.type} {...card} space={space} comp={comp} machine={machine} driver={driverComp} />
          )
        }
        return <BehaviourCard key={comp.type} {...card} space={space} comp={comp} />
      })}
      <AddComponentRow present={present} space={space} onAdd={onAdd} />
    </div>
  )
}

function AddComponentRow({ present, space, onAdd }: { present: Set<string>; space: SceneSpace; onAdd: (type: string) => void }) {
  const archetype = useArchetype()
  const [adding, setAdding] = useState('')
  const available = behaviourTypesIn(archetype.registry.components, space).filter((t) => !present.has(t))
  return (
    <div className="ed-add-comp">
      <select value={adding} onChange={(e) => setAdding(e.target.value)}>
        <option value="">{available.includes('Tilemap') ? '+ component…' : '+ behaviour…'}</option>
        {available.map((t) => (
          <option key={t} value={t}>
            {componentLabel(t, archetype)}
          </option>
        ))}
      </select>
      <button
        className="ed-mini"
        disabled={!adding}
        onClick={() => {
          onAdd(adding)
          setAdding('')
        }}
      >
        add
      </button>
    </div>
  )
}
