// An Animator's `layers` (issue #460, ADR 0068), read as the engine's
// animator-layers.ts reads them.
import { gltfNodeName } from '@waica/engine'
import { blendNamesOf, type AnimatorPropsScope } from './animator-blend-validation.js'
import { isJsonObject, objectRecord } from './component-metadata.js'
import { listOf } from './root-motion-validation.js'
import { add } from './validation-context.js'

/** What is wrong with a layer's shape, in words; empty when nothing is. */
function layerShapeProblems(layer: unknown): string[] {
  if (!isJsonObject(layer)) return ['it is not an object']
  const bones = listOf(layer.bones)
  const problems: string[] = []
  if (bones.length === 0 || bones.some((bone) => typeof bone !== 'string')) problems.push('its bones are not a list with at least one bone name')
  if (layer.clip !== undefined && typeof layer.clip !== 'string') problems.push('its clip is not the name of one')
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

/**
 * A layer's names against the glbs: `missing-layer-bone` for each of its bones
 * the Model lacks, and `missing-clip` for a clip none of the files has (a
 * blend's name included: a layer plays clips alone). An empty clip is none.
 */
export function validateLayerReferences(props: Record<string, unknown>, { clips, bones }: LayerTargets, { file, context }: AnimatorPropsScope): void {
  const blends = new Set(blendNamesOf(props))
  for (const [name, layer] of Object.entries(objectRecord(props.layers))) {
    const { bones: named, clip } = objectRecord(layer)
    const ref = `Animator.layers.${name}`
    for (const [index, bone] of listOf(named).entries()) {
      if (typeof bone !== 'string' || bones.has(gltfNodeName(bone))) continue
      add(context, 'error', 'missing-layer-bone', `Animator layer "${name}" names "${bone}", which is not a bone of its Model.`, file, `${ref}.bones.${index}`)
    }
    if (typeof clip !== 'string' || clip === '' || clips.has(clip)) continue
    const why = blends.has(clip) ? ' (a blend; a layer plays clips alone)' : ''
    add(context, 'error', 'missing-clip', `Animator layer "${name}" names missing animation clip "${clip}"${why}.`, file, `${ref}.clip`)
  }
}
