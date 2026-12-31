// The Animator's Layers section (issue #460, ADR 0068): one card per layer with
// its name, the bones it takes and the clip it plays from the start, if any.
// The bones are typed, as the bone an entity hangs from is: validate_project
// says which one the Model lacks. A layer is stored as a blend is, a record by
// name, so its edits are the blends': each writes the whole `layers` object
// once. The stage's preview shows the base alone.
import { useState, type ReactNode } from 'react'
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

/** One layer: its name, its bones and its clip. */
function LayerCard({ name, layer, clips, taken, onChange, onRename, onRemove }: LayerCardProps) {
  return (
    <div className="ed-blend" role="group" aria-label={`Layer ${name}`}>
      <div className="ed-blend-head">
        <span>{name}</span>
        <button className="ed-mini" aria-label={`Remove the ${name} layer`} title="Remove this layer" onClick={onRemove}>
          ✕
        </button>
      </div>
      <EntryNameField name={name} taken={taken} onRename={onRename} />
      <LayerBonesField bones={bonesOf(layer)} onChange={(bones) => onChange({ ...layer, bones })} />
      <div className="ed-blend-point">
        <GlbClipField
          clip={typeof layer.clip === 'string' ? layer.clip : ''}
          clips={clips}
          optional
          onChange={(clip) => onChange(clip === '' ? omitting(layer, 'clip') : { ...layer, clip })}
        />
      </div>
    </div>
  )
}

/** The bones a layer names; anything that is not a name is dropped. */
function bonesOf(layer: StoredLayer): string[] {
  const bones: unknown[] = Array.isArray(layer.bones) ? layer.bones : []
  return bones.filter((bone) => typeof bone === 'string')
}

/** The bones as one text, their names between commas, saved on Enter or when the field loses focus. */
function LayerBonesField({ bones, onChange }: { bones: readonly string[]; onChange: (bones: string[]) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const saved = bones.join(', ')
  const commit = (): void => {
    if (draft === null) return
    const next = draft.split(',').map((bone) => bone.trim()).filter((bone) => bone !== '')
    if (next.join(', ') !== saved) onChange(next)
    setDraft(null)
  }
  return (
    <label className="ed-row" title="Each bone takes everything under it: the spine is the whole upper body">
      <span>bones</span>
      <input
        type="text"
        placeholder="spine, tail"
        value={draft ?? saved}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  )
}
