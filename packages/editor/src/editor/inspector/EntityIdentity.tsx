import { countOverrides } from '../../scene/ops'
import { NumberField } from '../NumberField'
import type { EntityInspectorProps } from './EntityInspector'
import { Vec3Row } from './Vec3Row'

/** A 3D scene entity's transform: position (X/Y/Z), rotation in degrees and scale. */
function TransformRows({
  entity,
  onTransform,
}: Pick<EntityInspectorProps, 'entity'> & Required<Pick<EntityInspectorProps, 'onTransform'>>) {
  const [x, y, z = 0] = entity.position ?? [0, 0]
  return (
    <>
      <Vec3Row label="position" value={[x, y, z]} step={0.5} onChange={(position) => onTransform(entity.name, { position })} />
      <Vec3Row label="rotation" value={entity.rotation ?? [0, 0, 0]} step={5} onChange={(rotation) => onTransform(entity.name, { rotation })} />
      <Vec3Row label="scale" value={entity.scale ?? [1, 1, 1]} step={0.1} onChange={(scale) => onTransform(entity.name, { scale })} />
    </>
  )
}

/** The parents the select offers: the candidates, and the current parent even when it is no longer one (a shared name). */
const parentChoices = (current: string | undefined, candidates: readonly string[]): readonly string[] =>
  current === undefined || candidates.includes(current) ? candidates : [current, ...candidates]

/**
 * Which entity this one hangs from (ADR 0050): a pick keeps it where it
 * stands, its transform rewritten in its new parent's frame; in a 3D scene a
 * child may hang from a bone of its parent's Model instead.
 */
function ParentRows({ entity, space, parents = [], onParent, onBone }: Pick<EntityInspectorProps, 'entity' | 'space' | 'parents' | 'onParent' | 'onBone'>) {
  const choices = parentChoices(entity.parent, parents)
  if (!onParent || choices.length === 0) return null
  return (
    <>
      <label className="ed-row">
        <span>parent</span>
        <select value={entity.parent ?? ''} onChange={(e) => onParent(entity.name, e.target.value || null)}>
          <option value="">none — a root</option>
          {choices.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {space === '3d' && onBone && <BoneRow entity={entity} onBone={onBone} />}
    </>
  )
}

/** A 3D child's bone: the name of a node of its parent's Model, or a Bone Path when it repeats (`Squire/hand.r`, ADR 0060), written on blur; empty hangs it from the parent itself. */
function BoneRow({ entity, onBone }: Pick<EntityInspectorProps, 'entity'> & Required<Pick<EntityInspectorProps, 'onBone'>>) {
  if (entity.parent === undefined) return null
  const current = entity.bone ?? ''
  return (
    <label className="ed-row">
      <span>bone</span>
      <input
        type="text"
        placeholder="the parent itself"
        defaultValue={current}
        key={`${entity.name}:${current}`}
        onBlur={(e) => {
          const next = e.target.value.trim()
          if (next !== current) onBone(entity.name, next || null)
        }}
      />
    </label>
  )
}

/** The entity's name, what it hangs from and its scene position (a 3D scene's whole transform; a child's is local). */
export function EntityIdentityRows(props: Pick<EntityInspectorProps, 'entity' | 'space' | 'parents' | 'onRename' | 'onMove' | 'onTransform' | 'onParent' | 'onBone'>) {
  const { entity, space, onRename, onMove, onTransform } = props
  const [x, y] = entity.position ?? [0, 0]
  return (
    <>
      <label className="ed-row">
        <span>name</span>
        <input
          type="text"
          defaultValue={entity.name}
          key={entity.name}
          onBlur={(e) => {
            const next = e.target.value.trim()
            if (next && next !== entity.name) onRename(entity.name, next)
          }}
        />
      </label>
      <ParentRows {...props} />
      {space === '3d' && onTransform ? (
        <TransformRows entity={entity} onTransform={onTransform} />
      ) : (
        <div className="ed-row ed-row-xy">
          <span>position</span>
          <NumberField step={0.5} value={x} onChange={(t) => onMove(entity.name, [Number(t), y])} />
          <NumberField step={0.5} value={y} onChange={(t) => onMove(entity.name, [x, Number(t)])} />
        </div>
      )}
    </>
  )
}

/** The "instance of <prefab>" chip, with the override count and how to act on overrides. */
export function InstanceChip({ entity, onOpenPrefab }: Pick<EntityInspectorProps, 'entity' | 'onOpenPrefab'>) {
  const overrideCount = countOverrides(entity)
  const prefabRef = entity.prefab
  return (
    <>
      {prefabRef && (
        <button
          className="ed-prefab-chip"
          title="Open this prefab"
          onClick={() => onOpenPrefab(prefabRef)}
        >
          instance of {prefabRef}
          {overrideCount > 0 && ` · ${overrideCount} override${overrideCount === 1 ? '' : 's'}`}
        </button>
      )}
      {overrideCount > 0 && (
        <div className="ed-hint">
          ● marks props changed here — ↺ resets to the prefab's value, ⤒ applies yours to the
          prefab
        </div>
      )}
    </>
  )
}
