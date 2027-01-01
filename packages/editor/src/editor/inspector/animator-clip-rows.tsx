// The Animator's clip rows (issue #173 CA-5, CA-6, CA-8): its initial clip and
// its per-clip overrides, offered from the clips of the glb its Model draws,
// of its animation files (issue #441) and the Animator's own blends when the
// editor can read them all, typed by hand when it cannot. A stored name the
// glbs lack stays as it is, marked missing, and is never rewritten. An
// override's fade (issue 205 CA-18) is empty when it inherits the Animator's;
// its root motion (issue #207), root turn (issue #509) and in place (issue #564)
// are stored only when on.
import { useContext, useState, type ComponentProps, type ReactNode } from 'react'
import type { SceneComponentJson } from '@waica/engine'
import { useArchetype } from '../../project/archetype'
import { useAnimatorGlbClips, useModelBones } from '../glb-clips'
import { MissingOption, missingOptionClass } from '../missing-option'
import { NumberField } from '../NumberField'
import { SuggestedInput } from '../SuggestedInput'
import { componentDefaults, playableClips } from './component-meta'
import { RefTargetsContext } from './ref-targets-context'

/** An override as stored: AnimatorClipOverride plus whatever else the JSON holds. */
type StoredOverride = Record<string, unknown>
type ClipOverrides = Record<string, StoredOverride>

/** What the inspected entity's or prefab's Animator plays, as its rows offer it. */
export interface InspectedAnimator {
  /** The clips of the glb its Model draws, then its animation files'; null while one of the files is unknown. */
  glbClips: readonly string[] | null
  /** The clips of the files that could be read: all of `glbClips`, and what is still offered while that is null. */
  readClips: readonly string[]
  /** The names `play` accepts: the glbs' clips, then the Animator's blends; null while the glbs' are unknown. */
  playable: readonly string[] | null
  /** The fade a clip without its own inherits: the Animator's `fade`, else its default. */
  fade: number
  /** The resolved components of the inspected entity or prefab. */
  components: readonly SceneComponentJson[]
}

/** The inspected entity's or prefab's Animator: its glb clips, its blends and its fade. */
export function useInspectedAnimator(): InspectedAnimator {
  const archetype = useArchetype()
  const components = useContext(RefTargetsContext).entity?.components ?? []
  const { known: glbClips, read: readClips } = useAnimatorGlbClips(components)
  const animator = components.find((component) => component.type === 'Animator')
  const own = animator?.props?.fade
  const fallback = animator ? componentDefaults(animator, archetype).fade : undefined
  const fade = typeof own === 'number' ? own : typeof fallback === 'number' ? fallback : 0
  return { glbClips, readClips, playable: glbClips && playableClips(glbClips, components), fade, components }
}

/** A clip name typed by hand, while one of the Animator's files is unknown: the clips of the files that were read are suggested. */
export function TypedClipInput(input: ComponentProps<'input'>) {
  return <SuggestedInput suggestions={useInspectedAnimator().readClips} {...input} />
}

interface ClipRowProps {
  /** The row's name, with its override marks. */
  name: ReactNode
  value: unknown
  onChange: (value: unknown) => void
}

/** `Animator.initialClip`: a select over the glbs' clips and the blends, "(none)" first, or a typed name while they are unknown. */
export function AnimatorInitialClipRow({ name, value, onChange }: ClipRowProps) {
  const clips = useInspectedAnimator().playable
  const clip = typeof value === 'string' ? value : ''
  if (!clips) {
    return (
      <label className="ed-row">
        {name}
        <TypedClipInput value={clip} onChange={(e) => onChange(e.target.value)} />
      </label>
    )
  }
  const missing = clip !== '' && !clips.includes(clip)
  return (
    <label className="ed-row">
      {name}
      <select className={missingOptionClass(missing)} value={clip} onChange={(e) => onChange(e.target.value)}>
        <option value="">(none)</option>
        {missing && <MissingOption value={clip} />}
        {clips.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The overrides an Animator's `clips` holds, dropping anything that is not one. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The overrides an Animator's `clips` holds, each kept whole (an edit rewrites only the field it changes). */
function overridesOf(value: unknown): ClipOverrides {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1])))
}

interface ClipOverrideProps {
  name: string
  override: StoredOverride
  /** The glb is readable and has no clip or blend of this name. */
  missing: boolean
  /** The fade an empty `fade` inherits. */
  inheritedFade: number
  onChange: (override: StoredOverride) => void
  onRemove: () => void
}

const JOINT_PREFIX = 'joint:'

/** A separate option value for an invalid prop, even if the file has a joint named "invalid". */
function rootBoneSelection(value: unknown, bones: readonly string[] | null): { key: string; unavailable?: string } {
  if (value === undefined || value === '') return { key: '' }
  if (typeof value !== 'string') return { key: 'invalid', unavailable: 'Invalid root motion bone' }
  return { key: `${JOINT_PREFIX}${value}`, unavailable: bones?.includes(value) ? undefined : `${value} — unavailable` }
}

/** `Animator.rootBone`: automatic or an authored joint name of the sibling Model. */
export function AnimatorRootBoneRow({ name, value, onChange }: ClipRowProps) {
  const archetype = useArchetype()
  const { entity, texture } = useContext(RefTargetsContext)
  const bones = useModelBones(entity?.components ?? [], archetype.art, texture.urlFor)
  const { key, unavailable } = rootBoneSelection(value, bones)
  return (
    <label className="ed-row">
      {name}
      <select className={missingOptionClass(unavailable !== undefined)} aria-invalid={unavailable !== undefined} value={key} onChange={(e) => onChange(e.target.value.slice(JOINT_PREFIX.length))}>
        <option value="">Automatic</option>
        {unavailable && <option value={key} disabled>{unavailable}</option>}
        {bones?.map((option) => <option key={option} value={`${JOINT_PREFIX}${option}`}>{option}</option>)}
      </select>
    </label>
  )
}

/** A stored override or layer without `key`: an emptied fade inherits the Animator's again, an unchecked root motion plays in place, a layer's "(none)" clip leaves it silent. */
export function omitting(stored: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(stored).filter(([name]) => name !== key))
}

const ROOT_OPTIONS = {
  rootMotion: { label: 'root motion', title: "Moves the entity by the clip's root travel instead of playing it in place" },
  rootTurn: { label: 'root turn', title: "Turns the entity by the clip's root rotation around Y" },
  inPlace: { label: 'in place', title: 'Holds the root still on x and z without moving the entity' },
}

type RootOption = keyof typeof ROOT_OPTIONS

/** Each option is stored independently, and only when checked. */
function RootCheckbox({ field, override, onChange }: Pick<ClipOverrideProps, 'override' | 'onChange'> & { field: RootOption }) {
  const { title, label } = ROOT_OPTIONS[field]
  return (
    <label title={title}>
      {label}
      <input
        type="checkbox"
        checked={override[field] === true}
        onChange={(e) => onChange(e.target.checked ? { ...override, [field]: true } : omitting(override, field))}
      />
    </label>
  )
}

/** One override: its loop checkbox, its speed, its fade (empty inherits), its root options and its removal. */
function ClipOverrideRow({ name, override, missing, inheritedFade, onChange, onRemove }: ClipOverrideProps) {
  const label = missing ? `${name} — missing ⚠` : name
  const setSpeed = (text: string): void => {
    const speed = Number(text)
    if (text.trim() !== '' && Number.isFinite(speed)) onChange({ ...override, speed })
  }
  const setFade = (text: string): void => {
    const fade = Number(text)
    if (text.trim() === '') onChange(omitting(override, 'fade'))
    else if (Number.isFinite(fade) && fade >= 0) onChange({ ...override, fade })
  }
  return (
    <div className={`ed-clip-override ${missing ? 'is-missing' : ''}`} role="group" aria-label={label}>
      <span className="ed-clip-override-name">{label}</span>
      <label>
        loop
        <input type="checkbox" checked={override.loop !== false} onChange={(e) => onChange({ ...override, loop: e.target.checked })} />
      </label>
      <label>
        speed
        <NumberField step={0.1} value={typeof override.speed === 'number' ? override.speed : 1} onChange={setSpeed} />
      </label>
      <label>
        fade
        <NumberField
          step={0.05}
          min={0}
          value={typeof override.fade === 'number' ? override.fade : ''}
          placeholder={String(inheritedFade)}
          title={`Empty: inherits the Animator fade, ${inheritedFade} s`}
          onChange={setFade}
        />
      </label>
      {(['rootMotion', 'rootTurn', 'inPlace'] as const).map((field) => <RootCheckbox key={field} field={field} override={override} onChange={onChange} />)}
      <button className="ed-mini" aria-label={`Remove the ${name} override`} title="Remove this override" onClick={onRemove}>
        ✕
      </button>
    </div>
  )
}

/** Adds an override: a select over the clips not overridden yet, or a typed name while the clips are unknown. */
function AddClipOverride({ clips, taken, onAdd }: { clips: readonly string[] | null; taken: readonly string[]; onAdd: (name: string) => void }) {
  const [draft, setDraft] = useState('')
  if (!clips) {
    return (
      <TypedClipInput
        aria-label="Add override"
        placeholder="clip name, then Enter"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          const name = draft.trim()
          if (e.key !== 'Enter' || name === '' || taken.includes(name)) return
          onAdd(name)
          setDraft('')
        }}
      />
    )
  }
  return (
    <select aria-label="Add override" value="" onChange={(e) => e.target.value && onAdd(e.target.value)}>
      <option value="">add override…</option>
      {clips
        .filter((clip) => !taken.includes(clip))
        .map((clip) => (
          <option key={clip} value={clip}>
            {clip}
          </option>
        ))}
    </select>
  )
}

/**
 * `Animator.clips`, the "Clip overrides" row: each overridden clip (or blend)
 * with its loop, speed, fade and root motion, a remove button, and the control that adds one. Every
 * change writes the whole `clips` object once, so it is one commit.
 */
export function AnimatorClipOverridesRow({ name: rowName, value, onChange }: ClipRowProps) {
  const { playable: clips, fade } = useInspectedAnimator()
  const overrides = overridesOf(value)
  const names = Object.keys(overrides)
  const without = (name: string): ClipOverrides => Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== name))
  return (
    <div className="ed-param-block ed-clip-overrides" role="group" aria-label="Clip overrides">
      <div className="ed-row">
        {rowName}
        <AddClipOverride clips={clips} taken={names} onAdd={(name) => onChange({ ...overrides, [name]: {} })} />
      </div>
      {names.map((name) => (
        <ClipOverrideRow
          key={name}
          name={name}
          override={overrides[name] ?? {}}
          missing={clips !== null && !clips.includes(name)}
          inheritedFade={fade}
          onChange={(override) => onChange({ ...overrides, [name]: override })}
          onRemove={() => onChange(without(name))}
        />
      ))}
    </div>
  )
}
