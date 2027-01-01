import { useState } from 'react'
import { groundPngProblem, type GroundMaterialIssue } from '@waica/engine'
import { isJsonObject } from '../../json-object'
import { groundPngChoices, groundTextureChoices, useWeightImageChoice } from '../ground-images'
import { texturePeriodProblem } from '../ground-prop-edits'
import type { ArtItem, ProjectArt } from '../use-project-art'
import { CommittedColor, colorInputValue } from './CommittedColor'
import { CommittedNumber } from './CommittedNumber'
import { useGroundMaterialIssue } from './ground-material-diagnostics'
import { OverridableName } from './PropRow'
import { ProjectImagePicker } from './TextureControls'

type Fields = Record<string, unknown>
type Group = { layers: unknown[] } & Fields
const fields = (value: unknown): Fields => isJsonObject(value) ? value : {}
const defaultRule = () => ({ heightAbove: 0 })
const defaultLayer = () => ({ color: 0x808080, texturePeriod: 1 })

interface GroundMaterialsRowProps {
  entity: string
  model: Fields
  art: ArtItem[]
  textureFiles?: ProjectArt['textureFiles']
  onChange: (value: Group | undefined) => void
  onReset?: () => void
}

/** Keep authored fields verbatim until a control commits a change. */
export function GroundMaterialsRow({ entity, model, art, textureFiles, onChange, onReset }: GroundMaterialsRowProps) {
  const authored = fields(model.groundMaterials)
  const layers: unknown[] = Array.isArray(authored.layers) ? authored.layers : []
  const hasMap = Object.hasOwn(authored, 'weightMap')
  const issue = useGroundMaterialIssue({ props: model, art, entity, textureFiles })
  const writeLayers = (layers: unknown[]): void => onChange(layers.length ? { ...authored, layers } : undefined)
  const replaceSource = (weightMap: string | undefined): void => {
    const rest = { ...authored }
    delete rest.weightMap
    const next = layers.map((value) => {
      const layer = { ...fields(value) }
      delete layer.rule
      return weightMap === undefined ? { ...layer, rule: defaultRule() } : layer
    })
    onChange(weightMap === undefined ? { ...rest, layers: next } : { ...rest, weightMap, layers: next })
  }
  return (
    <section className="ed-comp" aria-label="Ground materials">
      <header className="ed-comp-head">
        <OverridableName label="Ground materials" overridden={onReset !== undefined} onReset={onReset} />
      </header>
      <div data-ground-field="layers">
        <button className="ed-mini" disabled={layers.length >= 3} onClick={() => writeLayers([...layers, hasMap ? defaultLayer() : { ...defaultLayer(), rule: defaultRule() }])}>Add material</button>
        <FieldProblem issue={issue} field="layers" />
      </div>
      {layers.length > 0 && <WeightSource materials={JSON.stringify(authored)} map={authored.weightMap} hasMap={hasMap}
        entity={entity} art={art} issue={issue} onChange={replaceSource} />}
      <GroundLayers layers={layers} art={art} hasMap={hasMap} issue={issue} onChange={writeLayers} />
    </section>
  )
}

function WeightSource({ materials, map, hasMap, art, issue, entity, onChange }: {
  materials: string; map: unknown; hasMap: boolean; art: ArtItem[]; issue?: GroundMaterialIssue; entity: string; onChange: (map?: string) => void
}) {
  const choices = groundPngChoices(art)
  const { choice, choose } = useWeightImageChoice(onChange, materials)
  const pick = (ref: string): void => {
    const item = choices.find((candidate) => candidate.uri === ref)
    if (item) choose(item)
  }
  return (
    <div data-ground-field="weightMap">
      <div className="ed-row">
        <span>Weight source</span>
        <span>{hasMap ? 'Image' : 'Rules'}</span>
        {hasMap && <button className="ed-mini" onClick={() => onChange()}>Use rules</button>}
      </div>
      <ImageChoice label="Choose weight image…" value={map} choices={choices} onChange={pick} />
      {choice?.status === 'pending' && <div className="ed-hint" role="status">Checking weight PNG…</div>}
      {choice?.status === 'dropped' && <div className="ed-hint" role="alert">The materials changed while the image was checked: choose it again.</div>}
      {choice?.status === 'invalid'
        ? <div className="ed-hint" role="alert">{groundPngProblem(entity, choice.ref, choice.message)}</div>
        : <FieldProblem issue={issue} field="weightMap" />}
    </div>
  )
}

/** Scene writes can clone layer objects. Keep row keys out of the saved data and move them with the layers. */
function useLayerKeys(layers: unknown[]) {
  const snapshot = JSON.stringify(layers)
  const [keys, setKeys] = useState(() => layerKeys(snapshot, layers.length, 0))
  if (keys.snapshot !== snapshot) setKeys(layerKeys(snapshot, layers.length, keys.generation + 1))
  return {
    ids: keys.ids,
    update: (next: unknown[], ids: string[]): void => setKeys({ ...keys, snapshot: JSON.stringify(next), ids }),
  }
}

function layerKeys(snapshot: string, count: number, generation: number) {
  return { snapshot, generation, ids: Array.from({ length: count }, (_, index) => `${generation}.${index}`) }
}

function moveItem<T>(values: T[], from: number, to: number): T[] {
  const next = [...values]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

function GroundLayers({ layers, art, hasMap, issue, onChange }: {
  layers: unknown[]; art: ArtItem[]; hasMap: boolean; issue?: GroundMaterialIssue; onChange: (layers: unknown[]) => void
}) {
  const choices = groundTextureChoices(art)
  const { ids, update } = useLayerKeys(layers)
  const commit = (next: unknown[], nextIds = ids): void => {
    update(next, nextIds)
    onChange(next)
  }
  return layers.map((value, index) => (
    <LayerRow key={ids[index]} index={index} layer={fields(value)} choices={choices} hasMap={hasMap} issue={issue}
      last={index === layers.length - 1}
      onMove={(to) => commit(moveItem(layers, index, to), moveItem(ids, index, to))}
      onRemove={() => commit(layers.filter((_, slot) => slot !== index), ids.filter((_, slot) => slot !== index))}
      onChange={(next) => commit(layers.map((layer, slot) => slot === index ? next : layer))} />
  ))
}

interface LayerControlProps {
  layer: Fields
  prefix: `layers.${number}`
  choices: ArtItem[]
  issue?: GroundMaterialIssue
  onChange: (layer: Fields) => void
}

type LayerFieldsProps = Omit<LayerControlProps, 'prefix'> & { index: number; hasMap: boolean }

function LayerRow({ index, last, onMove, onRemove, ...fields }: LayerFieldsProps & {
  last: boolean; onMove: (to: number) => void; onRemove: () => void
}) {
  return (
    <section className="ed-param-block" aria-label={`Material ${index + 1}`} data-ground-field={`layers.${index}`}>
      <header className="ed-comp-head">
        <span>Material {index + 1}</span>
        <button className="ed-mini" disabled={index === 0} onClick={() => onMove(index - 1)}>Move up</button>
        <button className="ed-mini" disabled={last} onClick={() => onMove(index + 1)}>Move down</button>
        <button className="ed-mini" onClick={onRemove}>Remove material</button>
      </header>
      <FieldProblem issue={fields.issue} field={`layers.${index}`} />
      <LayerFields {...fields} index={index} />
    </section>
  )
}

function LayerLook({ layer, prefix, choices, issue, onChange }: LayerControlProps) {
  const { color, texture } = layer
  const write = (key: 'color' | 'texture', value: string): void => {
    const next: Fields = { ...layer, [key]: value }
    delete next[key === 'color' ? 'texture' : 'color']
    onChange(next)
  }
  return (
    <>
      <div data-ground-field={`${prefix}.color`}>
        <CommittedColor name={<span>Color</span>} value={colorInputValue(color)} onCommit={(value) => write('color', value)} />
        {texture != null && <button className="ed-mini" onClick={() => write('color', colorInputValue(color))}>Use color</button>}
        <FieldProblem issue={issue} field={`${prefix}.color`} />
      </div>
      <div data-ground-field={`${prefix}.texture`}>
        <ImageChoice label="Choose texture…" value={texture} choices={choices} onChange={(ref) => write('texture', ref)} />
        <FieldProblem issue={issue} field={`${prefix}.texture`} />
      </div>
    </>
  )
}

function LayerFields({ index, hasMap, ...props }: LayerFieldsProps) {
  const { layer, issue, onChange } = props
  const { rule, texturePeriod } = layer
  const prefix: `layers.${number}` = `layers.${index}`
  return (
    <>
      <LayerLook {...props} prefix={prefix} />
      <div data-ground-field={`${prefix}.texturePeriod`}>
        <CommittedNumber name={<span>Texture period</span>} value={texturePeriod} placeholder={texturePeriod === undefined ? 'Default: 1' : undefined} validate={texturePeriodProblem} onChange={(texturePeriod) => onChange({ ...layer, texturePeriod })} />
        <FieldProblem issue={issue} field={`${prefix}.texturePeriod`} />
      </div>
      {(!hasMap || rule !== undefined) && (
        <div data-ground-field={`${prefix}.rule`}>
          <RuleFields value={rule} onChange={(rule) => onChange({ ...layer, rule })} />
          <FieldProblem issue={issue} field={`${prefix}.rule`} />
        </div>
      )}
    </>
  )
}

function RuleFields({ value, onChange }: { value: unknown; onChange: (rule: Fields) => void }) {
  const rule = fields(value)
  const kind = Object.hasOwn(rule, 'slopeAbove') ? 'slopeAbove' : 'heightAbove'
  const threshold = rule[kind]
  return (
    <>
      <label className="ed-row">
        <span>Rule</span>
        <select value={threshold === undefined ? '' : kind} onChange={(event) => onChange({ [event.target.value]: 0 })}>
          <option value="" disabled>Choose rule…</option>
          <option value="heightAbove">Above a height</option>
          <option value="slopeAbove">Above a slope</option>
        </select>
      </label>
      <CommittedNumber name={<span>{kind === 'slopeAbove' ? 'Slope threshold (degrees)' : 'Height threshold'}</span>} value={threshold} onChange={(number) => onChange({ [kind]: number })} />
    </>
  )
}

function ImageChoice({ label, value, choices, onChange }: { label: string; value: unknown; choices: ArtItem[]; onChange: (ref: string) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className="ed-row">
        <button className="ed-mini" onClick={() => setOpen(!open)} aria-expanded={open}>{label}</button>
        {typeof value === 'string' && <span className="ed-ro">{value}</span>}
      </div>
      {open && <ProjectImagePicker art={choices} onCancel={() => setOpen(false)} onPick={(ref) => {
        onChange(ref)
        setOpen(false)
      }} />}
    </>
  )
}

function FieldProblem({ issue, field }: { issue?: GroundMaterialIssue; field: GroundMaterialIssue['field'] }) {
  return issue?.field === field ? <div className="ed-hint" role="alert">{issue.message}</div> : null
}
