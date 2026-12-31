// An Animator's `layers` (issue #460, ADR 0068), the additive ones included
// (issue #465, ADR 0073), read as the engine's animator-layers.ts reads them.
import { gltfNodeName } from '@waica/engine'
import { blendNamesOf, type AnimatorPropsScope } from './animator-blend-validation.js'
import { isJsonObject, objectRecord } from './component-metadata.js'
import { listOf } from './root-motion-validation.js'
import { add } from './validation-context.js'

const isTextOrNone = (value: unknown): boolean => value === undefined || typeof value === 'string'

/** Whether a layer adds its clip, the one mode with a name. */
const isAdditive = (layer: Record<string, unknown>): boolean => layer.mode === 'additive'

/** Whether a layer says which bones it takes. An additive one may leave `bones` out, which is the whole body. */
function saysBones(layer: Record<string, unknown>): boolean {
  if (layer.bones === undefined) return isAdditive(layer)
  const bones = listOf(layer.bones)
  return bones.length > 0 && bones.every((bone) => typeof bone === 'string')
}

/** What is wrong with a layer's shape, in words; empty when nothing is. A `reference` counts only on an additive one, the one that reads it. */
function layerShapeProblems(layer: unknown): string[] {
  if (!isJsonObject(layer)) return ['it is not an object']
  const problems: string[] = []
  if (layer.mode !== undefined && !isAdditive(layer)) problems.push('its mode is not "additive", the only one there is')
  if (!saysBones(layer)) problems.push('its bones are not a list with at least one bone name')
  if (!isTextOrNone(layer.clip)) problems.push('its clip is not the name of one')
  if (isAdditive(layer) && !isTextOrNone(layer.reference)) problems.push('its reference is not the name of a clip')
  return problems
}

/** `invalid-layer`: a `layers` that is not an object of layers by name, or a layer the runtime leaves out. Needs no glb. */
export function validateLayerShapes(props: Record<string, unknown>, { file, context }: AnimatorPropsScope): void {
  if (props.layers !== undefined && !isJsonObject(props.layers)) {
    add(context, 'error', 'invalid-layer', 'Animator layers must be an object of layers by name; none plays.', file, 'Animator.layers')
  }
  for (const [name, layer] of Object.entries(objectRecord(props.layers))) {
    const problems = layerShapeProblems(layer)
    if (problems.length > 0) add(context, 'error', 'invalid-layer', `Animator layer "${name}" is malformed: ${problems.join('; ')}. It does not play.`, file, `Animator.layers.${name}`)
  }
}

/** What a layer may name: the glbs' clips and the Model's bones, these as three's loader keeps their names. */
export interface LayerTargets {
  readonly clips: ReadonlySet<string>
  readonly bones: ReadonlySet<string>
}

/** The clips a layer names, by the field that does: what it plays from the start and, for an additive one, its reference. An empty name is none. */
function namedClips(layer: Record<string, unknown>): [field: string, clip: string][] {
  const fields = isAdditive(layer) ? ['clip', 'reference'] : ['clip']
  return fields.flatMap((field): [string, string][] => {
    const clip = layer[field]
    return typeof clip === 'string' && clip !== '' ? [[field, clip]] : []
  })
}

/**
 * A layer's names against the glbs: `missing-layer-bone` for each of its bones
 * the Model lacks, and `missing-clip` for a clip none of the files has (a
 * blend's name included: a layer plays clips alone).
 */
export function validateLayerReferences(props: Record<string, unknown>, { clips, bones }: LayerTargets, { file, context }: AnimatorPropsScope): void {
  const blends = new Set(blendNamesOf(props))
  for (const [name, layer] of Object.entries(objectRecord(props.layers))) {
    const record = objectRecord(layer)
    const ref = `Animator.layers.${name}`
    for (const [index, bone] of listOf(record.bones).entries()) {
      if (typeof bone !== 'string' || bones.has(gltfNodeName(bone))) continue
      add(context, 'error', 'missing-layer-bone', `Animator layer "${name}" names "${bone}", which is not a bone of its Model.`, file, `${ref}.bones.${index}`)
    }
    for (const [field, clip] of namedClips(record)) {
      if (clips.has(clip)) continue
      const as = field === 'reference' ? ' as its reference' : ''
      const why = blends.has(clip) ? ' (a blend; a layer plays clips alone)' : ''
      add(context, 'error', 'missing-clip', `Animator layer "${name}" names missing animation clip "${clip}"${as}${why}.`, file, `${ref}.${field}`)
    }
  }
}
