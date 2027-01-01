import { useState } from 'react'
import type { GroundMaterialIssue } from '@waica/engine'
import { isJsonObject } from '../../json-object'
import { groundPngChoices, projectImageRef } from '../ground-images'
import type { ArtItem, ProjectArt } from '../use-project-art'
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
      {layers.length > 0 && <WeightSource map={authored.weightMap} hasMap={hasMap} art={art} issue={issue} onChange={replaceSource} />}
      <GroundLayers layers={layers} art={art} hasMap={hasMap} issue={issue} onChange={writeLayers} />
    </section>
  )
}

function WeightSource({ map, hasMap, art, issue, onChange }: {
  map: unknown; hasMap: boolean; art: ArtItem[]; issue?: GroundMaterialIssue; onChange: (map?: string) => void
}) {
  return (
    <div data-ground-field="weightMap">
      <div className="ed-row">
        <span>Weight source</span>
        <span>{hasMap ? 'Image' : 'Rules'}</span>
        {hasMap && <button className="ed-mini" onClick={() => onChange()}>Use rules</button>}
      </div>
      <ImageChoice label="Choose weight image…" value={map} choices={groundPngChoices(art)} onChange={onChange} />
      <FieldProblem issue={issue} field="weightMap" />
    </div>
  )
}

function GroundLayers({ layers, art, hasMap, issue, onChange }: {
  layers: unknown[]; art: ArtItem[]; hasMap: boolean; issue?: GroundMaterialIssue; onChange: (layers: unknown[]) => void
}) {
  const choices = art.filter((item) => item.kind === 'image' && !item.unbuilt)
  const move = (index: number, to: number): void => {
    const next = [...layers]
    next[index] = layers[to]
    next[to] = layers[index]
    onChange(next)
  }
  return layers.map((value, index) => (
    <section key={index} className="ed-param-block" aria-label={`Material ${index + 1}`} data-ground-field={`layers.${index}`}>
      <header className="ed-comp-head">
        <span>Material {index + 1}</span>
        <button className="ed-mini" disabled={index === 0} onClick={() => move(index, index - 1)}>Move up</button>
        <button className="ed-mini" disabled={index === layers.length - 1} onClick={() => move(index, index + 1)}>Move down</button>
        <button className="ed-mini" onClick={() => onChange(layers.filter((_, slot) => slot !== index))}>Remove material</button>
      </header>
      <FieldProblem issue={issue} field={`layers.${index}`} />
      <LayerFields layer={fields(value)} index={index} choices={choices} hasMap={hasMap} issue={issue}
        onChange={(next) => onChange(layers.map((layer, slot) => slot === index ? next : layer))} />
    </section>
  ))
}

function layerColor(value: unknown): string {
  if (typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)) return value.toLowerCase()
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff) return `#${value.toString(16).padStart(6, '0')}`
  return '#808080'
}

interface LayerControlProps {
  layer: Fields
  prefix: `layers.${number}`
  choices: ArtItem[]
  issue?: GroundMaterialIssue
  onChange: (layer: Fields) => void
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
        <label className="ed-row">
          <span>Color</span>
          <input type="color" value={layerColor(color)} onChange={(event) => write('color', event.target.value)} />
        </label>
        {texture != null && <button className="ed-mini" onClick={() => write('color', layerColor(color))}>Use color</button>}
        <FieldProblem issue={issue} field={`${prefix}.color`} />
      </div>
      <div data-ground-field={`${prefix}.texture`}>
        <ImageChoice label="Choose texture…" value={texture} choices={choices} onChange={(ref) => write('texture', ref)} />
        <FieldProblem issue={issue} field={`${prefix}.texture`} />
      </div>
    </>
  )
}

function LayerFields({ index, hasMap, ...props }: Omit<LayerControlProps, 'prefix'> & { index: number; hasMap: boolean }) {
  const { layer, issue, onChange } = props
  const { rule, texturePeriod } = layer
  const prefix: `layers.${number}` = `layers.${index}`
  return (
    <>
      <LayerLook {...props} prefix={prefix} />
      <div data-ground-field={`${prefix}.texturePeriod`}>
        <CommittedNumber label="Texture period" value={texturePeriod ?? 1} onChange={(texturePeriod) => onChange({ ...layer, texturePeriod })} />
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
      <CommittedNumber label={kind === 'slopeAbove' ? 'Slope threshold (degrees)' : 'Height threshold'} value={threshold} onChange={(number) => onChange({ [kind]: number })} />
    </>
  )
}

function ImageChoice({ label, value, choices, onChange }: { label: string; value: unknown; choices: ArtItem[]; onChange: (ref: string) => void }) {
  const [choosing, setChoosing] = useState(false)
  return (
    <>
      <div className="ed-row">
        <button className="ed-mini" onClick={() => setChoosing(!choosing)} aria-expanded={choosing}>{label}</button>
        {typeof value === 'string' && <span className="ed-ro">{value}</span>}
      </div>
      {choosing && <ProjectImagePicker art={choices} onCancel={() => setChoosing(false)} onPick={(ref) => {
        const picked = choices.find((item) => item.uri === ref)
        if (picked) onChange(projectImageRef(picked))
        setChoosing(false)
      }} />}
    </>
  )
}

/** One confirmed number edit, not one structural rebuild per digit. */
function CommittedNumber({ label, value, onChange }: { label: string; value: unknown; onChange: (number: number) => void }) {
  const text = typeof value === 'number' ? String(value) : ''
  return (
    <label className="ed-row">
      <span>{label}</span>
      <input key={text} type="number" step="any" defaultValue={text}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
        onBlur={(event) => {
          const next = event.currentTarget.valueAsNumber
          if (Number.isFinite(next) && next !== value) onChange(next)
          else event.currentTarget.value = text
        }} />
    </label>
  )
}

function FieldProblem({ issue, field }: { issue?: GroundMaterialIssue; field: GroundMaterialIssue['field'] }) {
  return issue?.field === field ? <div className="ed-hint" role="alert">{issue.message}</div> : null
}
