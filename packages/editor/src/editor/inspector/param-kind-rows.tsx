import { useContext, useState } from 'react'
import { IMAGE_RE, importForPick, isPickableImage, isShippedArt, pickerLabel, type ArtItem, type DroppedFile, type ImportArt } from '../use-project-art'
import { MissingOption, missingOptionClass } from '../missing-option'
import { NumberField } from '../NumberField'
import { modelFilesOf } from './component-meta'
import { RefTargetsContext } from './ref-targets-context'
import { TexturePicker, TexturePreview } from './TextureControls'
import { useTextureDrop, type TextureDropProps } from './use-texture-drop'

interface ParamKindRowProps {
  name: React.ReactNode
  value: unknown
  onChange: (value: unknown) => void
}

const finiteOr0 = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** A `[x, y]` or `[x, y, z]` param: one number field per axis, each named `<label> x|y|z`. */
export function VectorParamRow({
  label,
  name,
  value,
  axes,
  onChange,
}: ParamKindRowProps & { label: string; axes: readonly ('x' | 'y' | 'z')[] }) {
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
          onChange={(text) => onChange(numbers.map((current, at) => (at === index ? Number(text) : current)))}
        />
      ))}
    </div>
  )
}

type ListPoint = [number, number]

/** The `[x, y]` points of a `vector2-list` value, a missing or non-numeric coordinate read as 0. */
const listPoints = (value: unknown): ListPoint[] =>
  Array.isArray(value)
    ? value.map((point): ListPoint => {
      const pair = Array.isArray(point) ? point : []
      return [finiteOr0(pair[0]), finiteOr0(pair[1])]
    })
    : []

/**
 * A `vector2-list` param (a MovingPlatform's `path`): one row of x and y per
 * point, each named `<label> <n> x|y`, and buttons that add a point one unit
 * right of the last or drop the last; at least one point stays.
 */
export function VectorListParamRow({ label, name, value, onChange }: ParamKindRowProps & { label: string }) {
  const points = listPoints(value)
  const last = points.at(-1) ?? [0, 0]
  const setAxis = (index: number, axis: 0 | 1, text: string): void =>
    onChange(points.map((point, at): ListPoint => {
      if (at !== index) return point
      return axis === 0 ? [Number(text), point[1]] : [point[0], Number(text)]
    }))
  return (
    <div className="ed-param-block">
      <div className="ed-row">{name}</div>
      {points.map((point, index) => (
        <div key={index} className="ed-row ed-row-xy">
          <span>{`point ${index + 1}`}</span>
          <NumberField aria-label={`${label} ${index + 1} x`} step={0.5} value={point[0]} onChange={(text) => setAxis(index, 0, text)} />
          <NumberField aria-label={`${label} ${index + 1} y`} step={0.5} value={point[1]} onChange={(text) => setAxis(index, 1, text)} />
        </div>
      ))}
      <div className="ed-poly-tools">
        <div className="ed-hint">from where it starts</div>
        <div>
          <button className="ed-mini" type="button" onClick={() => onChange([...points, [last[0] + 1, last[1]]])}>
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

/** `files` with the one at `index` and the next one swapped. */
const swappedWithNext = (files: readonly string[], index: number): string[] => [
  ...files.slice(0, index),
  ...files.slice(index, index + 2).reverse(),
  ...files.slice(index + 2),
]

/**
 * A `kind: 'models'` param (Animator.animationFiles): a select per file, in
 * list order, with buttons that move it up or down (the order can matter) or
 * remove it, and a select that adds one. Every change writes the whole list
 * once, without what the engine ignores in it.
 */
export function ModelListParamRow({ label, name, value, onChange }: ParamKindRowProps & { label: string }) {
  const files = modelFilesOf(value)
  const add = (uri: string): void => {
    if (uri !== '') onChange([...files, uri])
  }
  return (
    <div className="ed-param-block" role="group" aria-label={label}>
      <div className="ed-row">
        {name}
        <ModelSelect label={`Add to ${label}`} uri="" empty="add a file…" onChange={add} />
      </div>
      {files.map((file, index) => {
        const which = `${label} ${index + 1}`
        return (
          <div key={index} className="ed-row ed-row-model-file">
            <ModelSelect label={which} uri={file} onChange={(uri) => onChange(files.map((each, at) => (at === index ? uri : each)))} />
            <button className="ed-mini" type="button" aria-label={`Move ${which} up`} disabled={index === 0} onClick={() => onChange(swappedWithNext(files, index - 1))}>
              ↑
            </button>
            <button className="ed-mini" type="button" aria-label={`Move ${which} down`} disabled={index === files.length - 1} onClick={() => onChange(swappedWithNext(files, index))}>
              ↓
            </button>
            <button className="ed-mini" type="button" aria-label={`Remove ${which}`} onClick={() => onChange(files.filter((_, at) => at !== index))}>
              ✕
            </button>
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
