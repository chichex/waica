import { useContext, useEffect, useState } from 'react'
import { IMAGE_RE, importForPick, isPickableImage, isShippedArt, pickerLabel, type ArtItem, type DroppedFile, type ImportArt } from '../use-project-art'
import { reportRejection } from '../../report-rejection'
import { MissingOption, missingOptionClass } from '../missing-option'
import { NumberField } from '../NumberField'
import { modelEntriesOf, type ModelListEntry } from './component-meta'
import { RefTargetsContext } from './ref-targets-context'
import { TexturePicker, TexturePreview } from './TextureControls'
import { useTextureDrop, type TextureDropProps } from './use-texture-drop'

interface ParamKindRowProps {
  name: React.ReactNode
  value: unknown
  onChange: (value: unknown) => void
}

/** Blank writes null so an explicit clear survives JSON and overrides a prefab's text. */
export function OptionalTextParamRow({ name, value, onChange }: ParamKindRowProps) {
  return (
    <label className="ed-row">
      {name}
      <input type="text" value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value || null)} />
    </label>
  )
}

const finiteOr0 = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** A `[x, y]` or `[x, y, z]` param: one number field per axis, each named `<label> x|y|z`. */
export function VectorParamRow({
  label,
  name,
  value,
  axes,
  min,
  onChange,
}: ParamKindRowProps & { label: string; axes: readonly ('x' | 'y' | 'z')[]; min?: number }) {
  const parts = Array.isArray(value) ? value : []
  const numbers = axes.map((_axis, index) => finiteOr0(parts[index]))
  return (
    <div className={`ed-row ${axes.length === 3 ? 'ed-row-xyz' : 'ed-row-xy'}`}>
      {name}
      {axes.map((axis, index) => (
        <NumberField
          key={axis}
          aria-label={`${label} ${axis}`}
          step={0.1}
          value={numbers[index] ?? 0}
          onChange={(text, badInput) => {
            const next = Number(text)
            if (min !== undefined && (badInput || !Number.isFinite(next))) return
            // Apply the floor on write, not as the base of the native step grid.
            onChange(numbers.map((current, at) => at !== index ? current : Math.max(min ?? -Infinity, next)))
          }}
        />
      ))}
    </div>
  )
}

/** Missing or non-numeric coordinates are shown as 0. */
function listPoints(value: unknown, axes: readonly string[]): number[][] {
  if (!Array.isArray(value)) return []
  return value.map((point: unknown) => axes.map((_axis, index) => finiteOr0(Array.isArray(point) ? point[index] : undefined)))
}

/**
 * One row of XY or XYZ per point, each field named `<label> <n> <axis>`,
 * and buttons that add a point one unit
 * right of the last or drop the last; at least one point stays.
 */
export function VectorListParamRow({ label, name, value, axes = ['x', 'y'], onChange }: ParamKindRowProps & { label: string; axes?: readonly string[] }) {
  const points = listPoints(value, axes)
  const last = points.at(-1) ?? axes.map(() => 0)
  const setAxis = (index: number, axis: number, text: string): void =>
    onChange(points.map((point, at) => at === index ? point.map((part, i) => i === axis ? Number(text) : part) : point))
  return (
    <div className="ed-param-block">
      <div className="ed-row">{name}</div>
      {points.map((point, index) => (
        <div key={index} className={`ed-row ${axes.length === 3 ? 'ed-row-xyz' : 'ed-row-xy'}`}>
          <span>{`point ${index + 1}`}</span>
          {axes.map((axis, at) => <NumberField key={axis} aria-label={`${label} ${index + 1} ${axis}`} step={0.5} value={point[at] ?? 0} onChange={(text) => setAxis(index, at, text)} />)}
        </div>
      ))}
      <div className="ed-poly-tools">
        <div className="ed-hint">from where it starts</div>
        <div>
          <button className="ed-mini" type="button" onClick={() => onChange([...points, last.map((part, index) => index === 0 ? part + 1 : part)])}>
            + point
          </button>
          <button className="ed-mini" type="button" disabled={points.length <= 1} onClick={() => onChange(points.slice(0, -1))}>
            − last
          </button>
        </div>
      </div>
    </div>
  )
}

interface ModelSelectProps {
  uri: string
  /** What the empty choice says; without it the select offers none. */
  empty?: string
  /** The select's accessible name, where no `<label>` gives it one. */
  label?: string
  onChange: (uri: string) => void
}

/** The project's model art as a select; a `uri` that is not in it stays, marked missing. */
function ModelSelect({ uri, empty, label, onChange }: ModelSelectProps) {
  const { texture } = useContext(RefTargetsContext)
  const models = texture.art.filter((item) => item.kind === 'model' && isShippedArt(item))
  const missing = uri !== '' && !models.some((item) => item.uri === uri)
  return (
    <select aria-label={label} className={missingOptionClass(missing)} value={uri} onChange={(e) => onChange(e.target.value)}>
      {empty !== undefined && <option value="">{empty}</option>}
      {missing && <MissingOption value={uri} />}
      {models.map((item) => (
        <option key={item.uri} value={item.uri}>
          {pickerLabel(item)}
        </option>
      ))}
    </select>
  )
}

/** A `kind: 'model'` param (Model.src): the project's model art as a select; empty means "none". */
export function ModelParamRow({ name, value, onChange }: ParamKindRowProps) {
  return (
    <label className="ed-row">
      {name}
      <ModelSelect uri={typeof value === 'string' ? value : ''} empty="none (use the shape)" onChange={onChange} />
    </label>
  )
}

/** `entries` with the one at `index` and the next one swapped. */
const swappedWithNext = (entries: readonly ModelListEntry[], index: number): ModelListEntry[] => [
  ...entries.slice(0, index),
  ...entries.slice(index, index + 2).reverse(),
  ...entries.slice(index + 2),
]

/** An entry as the list is written: its file alone when it has neither a bone map nor an `as` (issue #558), and no field it does not have. */
function writtenEntry({ file, boneMap, as }: ModelListEntry): unknown {
  if (boneMap === undefined && as === undefined) return file
  return { file, ...(boneMap === undefined ? {} : { boneMap }), ...(as === undefined ? {} : { as }) }
}

/** The project's bone maps as a select (issue #449); a name that is not among them, or anything else written there, stays, marked missing. */
function BoneMapSelect({ boneMap, label, onChange }: { boneMap: unknown; label: string; onChange: (boneMap: string | undefined) => void }) {
  const { names } = useContext(RefTargetsContext).boneMaps
  const chosen = typeof boneMap === 'string' ? boneMap : (JSON.stringify(boneMap) ?? '')
  const missing = chosen !== '' && !names.includes(chosen)
  return (
    <select aria-label={label} className={missingOptionClass(missing)} value={chosen} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">none</option>
      {missing && <MissingOption value={chosen} />}
      {names.map((each) => (
        <option key={each} value={each}>
          {each}
        </option>
      ))}
    </select>
  )
}

/**
 * A `kind: 'models'` param (Animator.animationFiles): a select per file, in
 * list order, with buttons that move it up or down (the order can matter) or
 * remove it and a select of its bone map, and a select that adds a file. Every
 * change writes the whole list once, without what the engine ignores in it.
 */
export function ModelListParamRow({ label, name, value, onChange }: ParamKindRowProps & { label: string }) {
  const entries = modelEntriesOf(value)
  const { refresh } = useContext(RefTargetsContext).boneMaps
  // The bone maps are written by hand or by an agent, maybe since the project opened.
  useEffect(() => reportRejection(refresh(), 'read the bone maps'), [refresh])
  const write = (next: readonly ModelListEntry[]): void => onChange(next.map(writtenEntry))
  const patch = (index: number, change: Partial<ModelListEntry>): void => write(entries.map((entry, at) => (at === index ? { ...entry, ...change } : entry)))
  const add = (uri: string): void => {
    if (uri !== '') write([...entries, { file: uri, boneMap: undefined, as: undefined }])
  }
  return (
    <div className="ed-param-block" role="group" aria-label={label}>
      <div className="ed-row">
        {name}
        <ModelSelect label={`Add to ${label}`} uri="" empty="add a file…" onChange={add} />
      </div>
      {entries.map(({ file, boneMap }, index) => {
        const which = `${label} ${index + 1}`
        return (
          <div key={index} className="ed-row ed-row-model-file">
            <ModelSelect label={which} uri={file} onChange={(uri) => patch(index, { file: uri })} />
            <button className="ed-mini" type="button" aria-label={`Move ${which} up`} disabled={index === 0} onClick={() => write(swappedWithNext(entries, index - 1))}>
              ↑
            </button>
            <button className="ed-mini" type="button" aria-label={`Move ${which} down`} disabled={index === entries.length - 1} onClick={() => write(swappedWithNext(entries, index))}>
              ↓
            </button>
            <button className="ed-mini" type="button" aria-label={`Remove ${which}`} onClick={() => write(entries.filter((_, at) => at !== index))}>
              ✕
            </button>
            <div className="ed-model-bone-map">
              <span>bone map</span>
              <BoneMapSelect label={`Bone map of ${which}`} boneMap={boneMap} onChange={(next) => patch(index, { boneMap: next })} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

interface OpenTextureProps {
  art: ArtItem[]
  uri: string
  dropping: boolean
  dragProps: TextureDropProps
  onChoose: (uri: string) => void
  onKeep: () => void
  onImport: (files: DroppedFile[]) => Promise<void>
}

function OpenTexture({
  art,
  uri,
  dropping,
  dragProps,
  onChoose,
  onKeep,
  onImport,
}: OpenTextureProps) {
  return (
    <>
      <TexturePicker
        art={art}
        hasTexture={uri !== ''}
        dropping={dropping}
        dragProps={dragProps}
        onPick={onChoose}
        onKeep={onKeep}
        onImport={onImport}
      />
      <button className="ed-mini" type="button" onClick={() => onChoose('')}>
        Clear image
      </button>
    </>
  )
}

async function importTextureImage(
  files: DroppedFile[],
  onImport: ImportArt,
  onChoose: (uri: string) => void,
): Promise<void> {
  const images = files.filter((file) => IMAGE_RE.test(file.file.name))
  const image = images[0]
  if (!image) return
  const uri = await importForPick(images, image, onImport)
  if (uri !== null) onChoose(uri)
}

function EmptyTexture({ dropping, dragProps, onOpen }: {
  dropping: boolean
  dragProps: TextureDropProps
  onOpen: () => void
}) {
  return (
    <button
      className={`ed-mini ${dropping ? 'is-dropping' : ''}`}
      type="button"
      onClick={onOpen}
      {...dragProps}
    >
      Choose image…
    </button>
  )
}

export function TextureParamRow({ name, value, onChange }: ParamKindRowProps) {
  const [choosing, setChoosing] = useState(false)
  const { texture } = useContext(RefTargetsContext)
  const art = texture.art.filter(isPickableImage)
  const uri = typeof value === 'string' ? value : ''
  const choose = (next: string): void => {
    onChange(next)
    setChoosing(false)
  }
  const importImage = (files: DroppedFile[]): Promise<void> => importTextureImage(
    files, texture.onImport, choose,
  )
  const { dropping, dragProps } = useTextureDrop(art, choose, importImage)
  const control = choosing ? (
    <OpenTexture
      art={art}
      uri={uri}
      dropping={dropping}
      dragProps={dragProps}
      onChoose={choose}
      onKeep={() => setChoosing(false)}
      onImport={importImage}
    />
  ) : uri ? (
    <TexturePreview
      texture={uri}
      art={art}
      urlFor={texture.urlFor}
      overridden={false}
      dropping={dropping}
      dragProps={dragProps}
      onChange={() => setChoosing(true)}
    />
  ) : (
    <EmptyTexture dropping={dropping} dragProps={dragProps} onOpen={() => setChoosing(true)} />
  )
  return <div className="ed-row">{name}<div>{control}</div></div>
}
