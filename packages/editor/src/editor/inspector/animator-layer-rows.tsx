// The Animator's Layers section (issue #460, ADR 0068): one card per layer with
// its name, whether it replaces the pose or adds to it (issue #465, ADR 0073),
// the bones it takes, the clip it plays from the start, if any, and the
// reference that an additive one measures its clips from.
// The bones are typed, as the bone an entity hangs from is: validate_project
// says which one the Model lacks. A layer is stored as a blend is, a record by
// name, so its edits are the blends': each writes the whole `layers` object
// once. The stage's preview shows the base alone.
import { useState, type ReactNode } from 'react'
import { missingOptionClass } from '../missing-option'
import { EntryNameField, GlbClipField } from './animator-blend-rows'
import {
  blendsOf as layersOf,
  nextName,
  renamedBlend as renamedLayer,
  withBlend as withLayer,
  withoutBlend as withoutLayer,
  type StoredBlend as StoredLayer,
} from './animator-blends-edit'
import { omitting, useInspectedAnimator } from './animator-clip-rows'

interface LayersRowProps {
  /** The section's name, with its override marks. */
  name: ReactNode
  value: unknown
  onChange: (value: unknown) => void
}

/** `Animator.layers`, the "Layers" section: a card per layer and the button that adds one. */
export function AnimatorLayersRow({ name, value, onChange }: LayersRowProps) {
  const { glbClips } = useInspectedAnimator()
  const layers = layersOf(value)
  const names = Object.keys(layers)
  return (
    <div className="ed-param-block" role="group" aria-label="Layers">
      <div className="ed-row">
        {name}
        <button className="ed-mini" onClick={() => onChange(withLayer(layers, nextName('Layer', names), { bones: [] }))}>
          Add layer
        </button>
      </div>
      {names.map((layerName) => (
        <LayerCard
          key={layerName}
          name={layerName}
          layer={layers[layerName] ?? {}}
          clips={glbClips}
          taken={names}
          onChange={(layer) => onChange(withLayer(layers, layerName, layer))}
          onRename={(to) => onChange(renamedLayer(layers, layerName, to))}
          onRemove={() => onChange(withoutLayer(layers, layerName))}
        />
      ))}
    </div>
  )
}

interface LayerCardProps {
  name: string
  layer: StoredLayer
  /** The glbs' clips it may play; null while unknown. */
  clips: readonly string[] | null
  /** Names a rename may not take: the other layers'. */
  taken: readonly string[]
  onChange: (layer: StoredLayer) => void
  onRename: (to: string) => void
  onRemove: () => void
}

/** One layer: its name, its mode, its bones, its clip and, when it is additive, its reference. */
function LayerCard({ name, layer, clips, taken, onChange, onRename, onRemove }: LayerCardProps) {
  const additive = layer.mode === 'additive'
  const wholeBody = additive && layer.bones === undefined
  const bones = bonesOf(layer)
  return (
    <div className="ed-blend" role="group" aria-label={`Layer ${name}`}>
      <div className="ed-blend-head">
        <span>{name}</span>
        <button className="ed-mini" aria-label={`Remove the ${name} layer`} title="Remove this layer" onClick={onRemove}>
          ✕
        </button>
      </div>
      <EntryNameField name={name} taken={taken} onRename={onRename} />
      <LayerModeField mode={layer.mode} onChange={(next) => onChange(next ? additiveLayer(layer) : replacingLayer(layer))} />
      <LayerBonesField
        bones={bones}
        invalid={additive && !wholeBody && bones.length === 0}
        placeholder={wholeBody ? 'the whole body' : 'spine, tail'}
        onChange={(next) => onChange(additive && next.length === 0 ? omitting(layer, 'bones') : { ...layer, bones: next })}
      />
      <LayerClipRow field="clip" layer={layer} clips={clips} onChange={onChange} />
      {additive && <LayerClipRow field="reference" layer={layer} clips={clips} onChange={onChange} />}
    </div>
  )
}

/** The layer as one that adds its clip. With no bones named it takes the whole body, which is said by leaving `bones` out: an empty list does not play. */
function additiveLayer(layer: StoredLayer): StoredLayer {
  return { ...(bonesOf(layer).length === 0 ? omitting(layer, 'bones') : layer), mode: 'additive' }
}

/** The layer as one that replaces the pose of its bones, without what only an additive one reads. */
function replacingLayer(layer: StoredLayer): StoredLayer {
  return omitting(omitting(layer, 'mode'), 'reference')
}

/** Whether the layer replaces the pose of its bones or adds to it; a stored mode that is neither shows as it is until one is chosen. */
function LayerModeField({ mode, onChange }: { mode: unknown; onChange: (additive: boolean) => void }) {
  const known = mode === undefined || mode === 'additive'
  return (
    <label className="ed-row" title="Additive adds how far the clip goes from its reference to whatever the body is doing">
      <span>mode</span>
      <select className={missingOptionClass(!known)} value={known ? (mode ?? 'replace') : 'invalid'} onChange={(e) => onChange(e.target.value === 'additive')}>
        {!known && <option value="invalid">{JSON.stringify(mode)} — invalid ⚠</option>}
        <option value="replace">replace</option>
        <option value="additive">additive</option>
      </select>
    </label>
  )
}

interface LayerClipRowProps {
  /** The layer's field that names the clip, which labels it. */
  field: 'clip' | 'reference'
  layer: StoredLayer
  clips: readonly string[] | null
  onChange: (layer: StoredLayer) => void
}

/** A clip that a layer names or leaves out, its row marked when the glbs have none of that name. */
function LayerClipRow({ field, layer, clips, onChange }: LayerClipRowProps) {
  const stored = layer[field]
  const clip = typeof stored === 'string' ? stored : ''
  const missing = clips !== null && clip !== '' && !clips.includes(clip)
  return (
    <div className={`ed-blend-point ${missing ? 'is-missing' : ''}`} title={field === 'reference' ? "The clip whose first frame is the pose to measure from; with none, each clip's own first frame" : undefined}>
      <GlbClipField label={field} clip={clip} clips={clips} optional onChange={(next) => onChange(next === '' ? omitting(layer, field) : { ...layer, [field]: next })} />
    </div>
  )
}

/** The bones a layer names; anything that is not a name is dropped. */
function bonesOf(layer: StoredLayer): string[] {
  const bones: unknown[] = Array.isArray(layer.bones) ? layer.bones : []
  return bones.filter((bone) => typeof bone === 'string')
}

interface LayerBonesFieldProps {
  bones: readonly string[]
  /** The layer is additive and stores a `bones` that names none, which does not play: Enter on the empty field takes it out. */
  invalid: boolean
  placeholder: string
  onChange: (bones: string[]) => void
}

/** The bones as one text, their names between commas, saved on Enter or when the field loses focus. */
function LayerBonesField({ bones, invalid, placeholder, onChange }: LayerBonesFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const saved = bones.join(', ')
  const commit = (text: string | null): void => {
    if (text === null) return
    const next = text.split(',').map((bone) => bone.trim()).filter((bone) => bone !== '')
    if (invalid || next.join(', ') !== saved) onChange(next)
    setDraft(null)
  }
  const title = invalid
    ? 'It names no bone, so the layer does not play: name one, or press Enter for the whole body'
    : 'Each bone takes everything under it: the spine is the whole upper body'
  return (
    <label className="ed-row" title={title}>
      <span>bones</span>
      <input
        type="text"
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        value={draft ?? saved}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => e.key === 'Enter' && commit(draft ?? (invalid ? '' : null))}
      />
    </label>
  )
}
