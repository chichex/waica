// The entries of an Animator's `animationFiles` and the bone maps they name
// (issue #449): `boneMaps` in src/game.json, each read as the engine's
// retarget-clip.ts reads it and checked against the two files it pairs.
import { boneMapOf, boneMapPairs, gltfNodeName, type BoneMapPairs } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { nodeNames } from './glb-document.js'
import { isIndex, listOf } from './root-motion-validation.js'
import { add, type FindingCode, type FindingSeverity, type ValidationContext } from './validation-context.js'

/** One file of an Animator's `animationFiles` and the bone map its entry names, undefined for none. */
export interface AnimationFileEntry {
  readonly file: string
  readonly boneMap: unknown
}

/** The files an Animator's `animationFiles` lists, in order, as the runtime reads them: what names no file is left out. */
export function animationFilesOf(props: Record<string, unknown>): AnimationFileEntry[] {
  return listOf(props.animationFiles).flatMap((entry) => {
    const { file, boneMap } = typeof entry === 'string' ? { file: entry, boneMap: undefined } : objectRecord(entry)
    return typeof file === 'string' && file !== '' ? [{ file, boneMap }] : []
  })
}

/** Where an Animator's files are checked: the file findings cite, its carrier (a prefab ref or a scene entity's name) and the context they join. */
export interface AnimationFilesScope {
  readonly file: string
  readonly ref: string
  readonly context: ValidationContext
}

/** The names of a glTF document's bones: the joints of its skins, the nodes three's loader makes bones. */
function jointNames(document: Record<string, unknown>): ReadonlySet<string> {
  const nodes = listOf(document.nodes).map(objectRecord)
  const joints = listOf(document.skins).flatMap((skin) => listOf(objectRecord(skin).joints)).filter(isIndex)
  return new Set(joints.map((joint) => nodes[joint]?.name).filter((name): name is string => typeof name === 'string' && name !== '').map(gltfNodeName))
}

/** The bones of every readable model file, by the keys `projectModelDocuments` reads them under; none for one with no skeleton. */
export function projectModelBones(documents: ReadonlyMap<string, Record<string, unknown>>): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map([...documents].map(([key, document]) => [key, jointNames(document)]))
}

/** The names of the Model's nodes a bone map can pair, as the conversion takes them: its bones, or every node of a Model of rigid pieces, which has none. */
export function pairableNodes(src: string, { modelBones, modelNodes }: Pick<ValidationContext, 'modelBones' | 'modelNodes'>): ReadonlySet<string> {
  const bones = modelBones.get(src)
  return bones?.size ? bones : new Set(nodeNames(modelNodes.get(src) ?? []))
}

/** What is wrong with the shape of an entry, or undefined; an empty text is an entry not chosen yet, which the runtime skips. */
function malformed(entry: unknown): string | undefined {
  if (typeof entry === 'string') return undefined
  const { file, boneMap } = objectRecord(entry)
  if (typeof file !== 'string' || file === '') return 'it names no file'
  return boneMap === undefined || typeof boneMap === 'string' ? undefined : 'its boneMap is not the name of one'
}

/**
 * The entries of `animationFiles` on their own, errors both, whatever the
 * Model: `invalid-animation-file`, one that is neither a path nor a file with
 * the name of a bone map, and `missing-bone-map`, a name `boneMaps` does not
 * have (or has something else than a map under).
 */
export function validateAnimationFileEntries(props: Record<string, unknown>, { file: carrier, ref, context }: AnimationFilesScope): void {
  const field = `${ref}:Animator.animationFiles`
  for (const entry of listOf(props.animationFiles)) {
    const why = malformed(entry)
    if (why === undefined) continue
    add(context, 'error', 'invalid-animation-file', `Animator on "${ref}": the entry ${JSON.stringify(entry)} of animationFiles is not valid: ${why}. Write a file's path, or { "file": <path>, "boneMap": <name in boneMaps of src/game.json> }.`, carrier, field)
  }
  for (const name of new Set(animationFilesOf(props).map(({ boneMap }) => boneMap))) {
    if (typeof name !== 'string' || boneMapOf(name, context.boneMaps)) continue
    add(context, 'error', 'missing-bone-map', `Animator on "${ref}": animationFiles names the bone map "${name}", which boneMaps in src/game.json does not have as an object, so the file plays without one.`, carrier, field)
  }
}

/** One thing wrong with a bone map; its message follows the map's name. */
interface BoneMapProblem {
  readonly severity: FindingSeverity
  readonly code: FindingCode
  readonly message: string
}

/** A model file and the names of its nodes that a bone map can pair. */
interface Skeleton {
  readonly file: string
  readonly nodes: ReadonlySet<string>
}

const list = (parts: readonly string[]): string => parts.join(', ')

/** The hips, the one bone the Model cannot do without: `bone-map-unknown-bone` when the map names none, or what is no bone of the Model. */
function hipsProblems({ hips }: BoneMapPairs, model: Skeleton): BoneMapProblem[] {
  if (model.nodes.has(hips)) return []
  const why = hips === '' ? 'names no "hips"' : `names the hips "${hips}", which is not a bone of "${model.file}"`
  return [{ severity: 'error', code: 'bone-map-unknown-bone', message: `${why}. Give the Model's own hips: without them its clips turn the bones and do not move them in space.` }]
}

/** `bone-map-duplicate-bone`: bones of the file that the map makes the same bone of the Model. */
function duplicateProblems({ bones }: BoneMapPairs): BoneMapProblem[] {
  const files = new Map<string, string[]>()
  for (const { file, model } of bones) if (model !== '') files.set(model, [...(files.get(model) ?? []), file])
  const twice = [...files].filter(([, sharing]) => sharing.length > 1)
  if (twice.length === 0) return []
  const which = list(twice.map(([model, sharing]) => `${sharing.map((file) => `"${file}"`).join(' and ')} are both "${model}"`))
  return [{ severity: 'error', code: 'bone-map-duplicate-bone', message: `gives several bones of the file one bone of the Model: ${which}. Keep one of each.` }]
}

/**
 * `bone-map-unknown-bone` for the pairs: an error for one that names no bone in
 * either file (or not even a name), and for a map written the other way round;
 * a warning for one that only one of the files has, as when a character with
 * fewer bones shares the map, since the runtime plays on without it.
 */
function pairProblems({ bones }: BoneMapPairs, model: Skeleton, clips: Skeleton): BoneMapProblem[] {
  if (bones.length > 0 && bones.every(({ file }) => model.nodes.has(file) && !clips.nodes.has(file))) {
    return [{ severity: 'error', code: 'bone-map-unknown-bone', message: `is written the other way round: its keys are bones of "${model.file}", and "${clips.file}" has none of them. Each key is a bone of the animation file and its value the Model's.` }]
  }
  const missing = bones.map((pair) => ({ ...pair, inClips: clips.nodes.has(pair.file), inModel: model.nodes.has(pair.model) }))
  const nowhere = missing.filter((pair) => pair.model === '' || (!pair.inClips && !pair.inModel))
  const half = missing.filter((pair) => pair.model !== '' && pair.inClips !== pair.inModel)
  const problems: BoneMapProblem[] = []
  if (nowhere.length > 0) {
    const pairs = list(nowhere.map(({ file, model: name }) => `"${file}": "${name}"`))
    problems.push({ severity: 'error', code: 'bone-map-unknown-bone', message: `has pairs whose bones are in neither file: ${pairs}. Each key is a bone of "${clips.file}" and its value a bone of "${model.file}".` })
  }
  if (half.length > 0) {
    const absent = list(half.map((pair) => (pair.inClips ? `"${pair.model}" is not a bone of "${model.file}"` : `"${pair.file}" is not in "${clips.file}"`)))
    problems.push({ severity: 'warning', code: 'bone-map-unknown-bone', message: `has pairs with a bone one of the files lacks, which are ignored: ${absent}.` })
  }
  return problems
}

/**
 * Each bone map an Animator's files name, against its Model and that file:
 * `bone-map-unknown-bone` and `bone-map-duplicate-bone`. Nothing is said
 * against a Model that cannot be read, nor of the pairs against a file that
 * cannot.
 */
export function validateBoneMaps(src: string, files: readonly AnimationFileEntry[], { file: carrier, ref, context }: AnimationFilesScope): void {
  if (!context.modelNodes.has(src)) return
  const model: Skeleton = { file: src, nodes: pairableNodes(src, context) }
  for (const { file, boneMap } of files) {
    const map = typeof boneMap === 'string' ? boneMapOf(boneMap, context.boneMaps) : undefined
    if (!map) continue
    const pairs = boneMapPairs(map)
    const roots = context.modelNodes.get(file)
    const unknown = roots ? pairProblems(pairs, model, { file, nodes: new Set(nodeNames(roots)) }) : []
    const problems = [...hipsProblems(pairs, model), ...duplicateProblems(pairs), ...unknown]
    for (const { severity, code, message } of problems) {
      add(context, severity, code, `Animator on "${ref}": bone map ${JSON.stringify(boneMap)} of animation file "${file}" ${message}`, carrier, `${ref}:Animator.animationFiles`)
    }
  }
}
