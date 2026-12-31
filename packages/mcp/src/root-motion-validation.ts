import { gltfClipNames, gltfJoints, gltfNodeName, gltfSceneNodeIndices } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { bindingNames, isIndex, listOf } from './glb-document.js'
import { add, type ValidationContext } from './validation-context.js'

export { isIndex, listOf } from './glb-document.js'

/**
 * What root motion reads of a model file (issue #207, ADR 0046), found from
 * its glTF document alone, never from its binary data.
 */
export interface ModelRootMotion {
  /** The effective root bone's name for diagnostics; null when the file has no skeleton. */
  readonly rootBone: string | null
  /** The clips with a position track on the root bone, by name. */
  readonly rootTracks: ReadonlySet<string>
}

const NO_SKELETON: ModelRootMotion = { rootBone: null, rootTracks: new Set() }

/** The first node in the loaded scene that draws a mesh with a skin, in traversal order. */
function firstSkinnedNode(document: Record<string, unknown>, nodes: readonly Record<string, unknown>[]): number | undefined {
  for (const index of gltfSceneNodeIndices(document)) {
    const node = nodes[index]
    if (isIndex(node?.mesh) && isIndex(node?.skin)) return index
  }
  return undefined
}

/** Each node's parent, by the `children` lists. */
function parentsOf(nodes: readonly Record<string, unknown>[]): Map<number, number> {
  const parents = new Map<number, number>()
  nodes.forEach((node, index) => {
    for (const child of listOf(node.children).filter(isIndex)) parents.set(child, index)
  })
  return parents
}

/**
 * The bone root motion reads, as the engine's `rootBoneOf` finds it in the
 * loaded file: the first joint of the first skinned mesh's skin, then up its
 * parents while they are joints too. Undefined for a file without one.
 */
function rootBoneIndex(document: Record<string, unknown>, nodes: readonly Record<string, unknown>[]): number | undefined {
  const skinned = firstSkinnedNode(document, nodes)
  if (skinned === undefined) return undefined
  const skins = listOf(document.skins).map(objectRecord)
  const skin = skins[Number(nodes[skinned]?.skin)]
  const first = listOf(skin?.joints)[0]
  if (!isIndex(first)) return undefined
  let bone = first
  const joints = new Set(skins.flatMap((each) => listOf(each.joints).filter(isIndex)))
  const parents = parentsOf(nodes)
  // A file whose children lists loop would never reach a top: stop after one lap of every node.
  for (let steps = 0; steps < nodes.length; steps += 1) {
    const parent = parents.get(bone)
    if (parent === undefined || !joints.has(parent)) break
    bone = parent
  }
  return bone
}

/** Whether a glTF animation moves `node`'s translation: three turns that channel into the node's position track. */
function movesNode(animation: unknown, node: number): boolean {
  return listOf(objectRecord(animation).channels).some((channel) => {
    const target = objectRecord(objectRecord(channel).target)
    return target.node === node && target.path === 'translation'
  })
}

/**
 * What root motion reads of one glTF document: its root bone and the clips
 * with a position track on it; null when the document has no default scene
 * (three's loader then gives the Model nothing to draw), so nothing is
 * judged. Only the document is read, so a clip whose track holds the root
 * still on x and z counts as moving it, as it does for the runtime, which
 * then moves the entity by nothing.
 */
export function gltfRootMotion(document: Record<string, unknown>): ModelRootMotion | null {
  // three's loader shows `scenes[scene || 0]`.
  const scene = listOf(document.scenes)[isIndex(document.scene) ? document.scene : 0]
  if (scene === undefined) return null
  const nodes = listOf(document.nodes).map(objectRecord)
  const root = rootBoneIndex(document, nodes)
  if (root === undefined) return NO_SKELETON
  const names = gltfClipNames(document)
  const rootTracks = new Set(listOf(document.animations).flatMap((animation, index) => (movesNode(animation, root) ? [names[index] ?? ''] : [])))
  const name = nodes[root]?.name
  return { rootBone: typeof name === 'string' && name ? gltfNodeName(name) : `node ${root}`, rootTracks }
}

/** The loaded scene of a readable model, including the data needed to resolve an explicit name. */
export interface ProjectModelRoot {
  readonly automatic: ModelRootMotion | null
  readonly document: Record<string, unknown>
  readonly bindings: ReadonlyMap<number, string>
  readonly joints: ReadonlyMap<string, number>
  readonly parents: ReadonlyMap<number, number>
}

/** The root motion facts of every readable model file, by the keys `projectModelDocuments` reads them under. */
export function projectModelRootMotion(documents: ReadonlyMap<string, Record<string, unknown>>): ReadonlyMap<string, ProjectModelRoot> {
  return new Map([...documents].map(([key, document]) => {
    const joints = new Map<string, number>()
    const all = gltfJoints(document)
    for (const id of gltfSceneNodeIndices(document)) {
      const name = all.get(id)
      if (name && !joints.has(name)) joints.set(name, id)
    }
    const parents = parentsOf(listOf(document.nodes).map(objectRecord))
    return [key, { automatic: gltfRootMotion(document), document, bindings: bindingNames(document), joints, parents }]
  }))
}

/** An explicit selection: raw name for the user, binding name for external position tracks. */
export interface NamedRootMotion extends ModelRootMotion {
  readonly binding: string | undefined
  /** The mapped hips that could give this joint a position track (the joint itself, or hips below it). */
  readonly mappedHips: ReadonlySet<string>
}

export function namedRootMotion(model: ProjectModelRoot | undefined, selection: unknown): NamedRootMotion | undefined {
  if (!model || typeof selection !== 'string' || selection === '') return undefined
  const root = model.joints.get(selection)
  if (root === undefined) return undefined
  const { document, bindings } = model
  const names = gltfClipNames(document)
  const rootTracks = new Set(listOf(document.animations).flatMap((animation, index) => (movesNode(animation, root) ? [names[index] ?? ''] : [])))
  return { rootBone: selection, binding: bindings.get(root), mappedHips: mappedHipsOf(model, root), rootTracks }
}

/** A conversion emits a position track on the mapped hips and their top joint. */
function mappedHipsOf({ document, bindings, parents }: ProjectModelRoot, root: number): ReadonlySet<string> {
  const joints = gltfJoints(document)
  const binding = bindings.get(root)
  const mappedHips = new Set(binding ? [binding] : [])
  if (joints.has(parents.get(root) ?? -1)) return mappedHips
  const below = new Set([root])
  for (const id of gltfSceneNodeIndices(document)) {
    if (!joints.has(id) || !below.has(parents.get(id) ?? -1)) continue
    below.add(id)
    const name = bindings.get(id)
    if (name) mappedHips.add(name)
  }
  return mappedHips
}

/** Where an Animator's root motion is checked: the file findings cite, its carrier (a prefab ref or a scene entity's name) and the context they join. */
interface RootMotionScope {
  readonly file: string
  readonly ref: string
  readonly context: ValidationContext
}

/** The `rootMotion` of each `clips` entry that sets one, by clip name. */
function rootMotionEntries(props: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(objectRecord(props.clips)).flatMap<[string, unknown]>(([name, override]) => {
    const record = objectRecord(override)
    return Object.hasOwn(record, 'rootMotion') ? [[name, record.rootMotion]] : []
  })
}

/**
 * `invalid-root-motion`: a `clips[name].rootMotion` that is not true or
 * false, which the runtime reads as false (the clip plays in place). Needs
 * no glb.
 */
export function validateRootMotionValues(props: Record<string, unknown>, { file, ref, context }: RootMotionScope): void {
  for (const [name, value] of rootMotionEntries(props)) {
    if (typeof value === 'boolean') continue
    add(context, 'error', 'invalid-root-motion', `Animator on "${ref}": clips.${name}.rootMotion must be true or false; got ${JSON.stringify(value)}, so the clip plays in place. Write true to move the entity by the clip, or remove it.`, file, `${ref}:Animator.clips.${name}.rootMotion`)
  }
}

/** The selection's type is checked even if there is no Model to read. */
export function validateRootBoneValue(value: unknown, { file, ref, context }: RootMotionScope): void {
  if (value === undefined || typeof value === 'string') return
  add(context, 'error', 'invalid-root-motion', `Animator on "${ref}": rootBone must be a string; got ${JSON.stringify(value)}. Use a joint name or an empty string for Automatic.`, file, `${ref}:Animator.rootBone`)
}

/** An explicit selection must be a joint in the loaded scene of the readable Model. */
export function validateRootBoneName(value: unknown, src: string, { file, ref, context }: RootMotionScope): void {
  if (typeof value !== 'string' || value === '') return
  const model = context.modelRootMotion.get(src)
  if (model && !model.joints.has(value)) {
    add(context, 'error', 'invalid-root-motion', `Animator on "${ref}": rootBone "${value}" is not a joint in the loaded scene of Model "${src}". Choose a joint in that scene or use Automatic.`, file, `${ref}:Animator.rootBone`)
  }
}

/** The Model's file as root motion judges it: what it reads of its skeleton (undefined when unknown) and its clips. */
export interface RootMotionFile {
  readonly model: ModelRootMotion | undefined
  readonly clips: ReadonlySet<string>
}

/**
 * A `rootMotion: true` the file cannot honour, as the runtime warns at the
 * first build: `root-motion-without-skeleton` when the Model's file has no
 * skeleton, `root-motion-without-root-track` when the clip has no position
 * track on its root bone. Both play the clip in place. Only clips of the
 * file are judged: a name that is not one is `missing-clip`, a blend's is
 * `blend-clip-override-ignored`. A file whose skeleton is unknown is not.
 */
export function validateRootMotionClips(props: Record<string, unknown>, { model, clips }: RootMotionFile, { file, ref, context }: RootMotionScope): void {
  if (!model) return
  for (const [name, value] of rootMotionEntries(props)) {
    if (value !== true || !clips.has(name)) continue
    const field = `${ref}:Animator.clips.${name}.rootMotion`
    const subject = `Animator on "${ref}": clips.${name}.rootMotion is true, but`
    if (model.rootBone === null) {
      add(context, 'warning', 'root-motion-without-skeleton', `${subject} the Model's file has no skeleton, so clip "${name}" plays in place. Remove rootMotion, or use a skinned model.`, file, field)
    } else if (!model.rootTracks.has(name)) {
      add(context, 'warning', 'root-motion-without-root-track', `${subject} clip "${name}" never moves the root bone "${model.rootBone}" (it has no position track on it), so it plays in place. Remove rootMotion, or pick a clip that travels.`, file, field)
    }
  }
}
