import { gltfClipNames, gltfNodeName } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { add, type ValidationContext } from './validation-context.js'

/**
 * What root motion reads of a model file (issue #207, ADR 0046), found from
 * its glTF document alone, never from its binary data.
 */
export interface ModelRootMotion {
  /** The root bone's name as three keeps it; null when the file has no skeleton. */
  readonly rootBone: string | null
  /** The clips with a position track on the root bone, by name. */
  readonly rootTracks: ReadonlySet<string>
}

const NO_SKELETON: ModelRootMotion = { rootBone: null, rootTracks: new Set() }

/** Whether a glTF value is an index into one of the document's lists. */
export const isIndex = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
/** An unchecked value as a list, empty when it is not one. */
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/**
 * The first node of the default scene, depth first in file order (the order
 * three's loader builds and traverses it), that draws a mesh with a skin;
 * undefined when none does.
 */
function firstSkinnedNode(scene: Record<string, unknown>, nodes: readonly Record<string, unknown>[]): number | undefined {
  const pending = listOf(scene.nodes).filter(isIndex).reverse()
  const seen = new Set<number>()
  for (let index = pending.pop(); index !== undefined; index = pending.pop()) {
    if (seen.has(index)) continue
    seen.add(index)
    const node = nodes[index]
    if (!node) continue
    if (isIndex(node.mesh) && isIndex(node.skin)) return index
    pending.push(...listOf(node.children).filter(isIndex).reverse())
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
function rootBoneIndex(document: Record<string, unknown>, scene: Record<string, unknown>, nodes: readonly Record<string, unknown>[]): number | undefined {
  const skinned = firstSkinnedNode(scene, nodes)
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
  const root = rootBoneIndex(document, objectRecord(scene), nodes)
  if (root === undefined) return NO_SKELETON
  const names = gltfClipNames(document)
  const rootTracks = new Set(listOf(document.animations).flatMap((animation, index) => (movesNode(animation, root) ? [names[index] ?? ''] : [])))
  const name = nodes[root]?.name
  return { rootBone: typeof name === 'string' && name ? gltfNodeName(name) : `node ${root}`, rootTracks }
}

/** The root motion facts of every readable model file with a default scene, by the keys `projectModelDocuments` reads them under. */
export function projectModelRootMotion(documents: ReadonlyMap<string, Record<string, unknown>>): ReadonlyMap<string, ModelRootMotion> {
  const facts = new Map<string, ModelRootMotion>()
  for (const [key, document] of documents) {
    const model = gltfRootMotion(document)
    if (model) facts.set(key, model)
  }
  return facts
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
