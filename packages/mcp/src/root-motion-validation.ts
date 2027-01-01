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
  /** The clips with a rotation track on the same joint. */
  readonly turnTracks: ReadonlySet<string>
  /** The joint's unique loader binding, if named. */
  readonly binding: string | undefined
}

const NO_SKELETON: ModelRootMotion = { rootBone: null, rootTracks: new Set(), turnTracks: new Set(), binding: undefined }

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

function rootTracksOf(document: Record<string, unknown>, node: number): Pick<ModelRootMotion, 'rootTracks' | 'turnTracks'> {
  const names = gltfClipNames(document)
  const rootTracks = new Set<string>()
  const turnTracks = new Set<string>()
  for (const [index, animation] of listOf(document.animations).entries()) {
    // The last clip of this name in the Model wins. Do not combine tracks from both clips.
    const name = names[index] ?? ''
    rootTracks.delete(name)
    turnTracks.delete(name)
    for (const channel of listOf(objectRecord(animation).channels)) {
      const target = objectRecord(objectRecord(channel).target)
      if (target.node !== node) continue
      if (target.path === 'translation') rootTracks.add(name)
      if (target.path === 'rotation') turnTracks.add(name)
    }
  }
  return { rootTracks, turnTracks }
}

/**
 * What root motion reads of one glTF document: its root bone and the clips
 * with a position track on it; null when the document has no default scene
 * (three's loader then gives the Model nothing to draw), so nothing is
 * judged. Only the document is read, so a clip whose track holds the root
 * still on x and z counts as moving it, as it does for the runtime, which
 * then moves the entity by nothing.
 */
export function gltfRootMotion(document: Record<string, unknown>, bindings = bindingNames(document)): ModelRootMotion | null {
  // three's loader shows `scenes[scene || 0]`.
  const scene = listOf(document.scenes)[isIndex(document.scene) ? document.scene : 0]
  if (scene === undefined) return null
  const nodes = listOf(document.nodes).map(objectRecord)
  const root = rootBoneIndex(document, nodes)
  if (root === undefined) return NO_SKELETON
  const name = nodes[root]?.name
  return { rootBone: typeof name === 'string' && name ? gltfNodeName(name) : `node ${root}`, binding: bindings.get(root), ...rootTracksOf(document, root) }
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
    const bindings = bindingNames(document)
    return [key, { automatic: gltfRootMotion(document, bindings), document, bindings, joints, parents }]
  }))
}

/** An explicit selection: raw name for the user, binding name for external position tracks. */
export interface NamedRootMotion extends ModelRootMotion {
  /** The mapped hips that could give this joint a position track (the joint itself, or hips below it). */
  readonly mappedHips: ReadonlySet<string>
}

export function namedRootMotion(model: ProjectModelRoot | undefined, selection: unknown): NamedRootMotion | undefined {
  if (!model || typeof selection !== 'string' || selection === '') return undefined
  const root = model.joints.get(selection)
  if (root === undefined) return undefined
  const { document, bindings } = model
  return { rootBone: selection, binding: bindings.get(root), mappedHips: mappedHipsOf(model, root), ...rootTracksOf(document, root) }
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

type RootOption = 'rootMotion' | 'rootTurn' | 'inPlace'

/** What a value of each option that is not a boolean is reported as. */
const INVALID_VALUE = {
  rootMotion: { code: 'invalid-root-motion', reason: 'so the clip plays in place. Write true to move the entity by the clip, or remove it.' },
  rootTurn: { code: 'invalid-root-turn', reason: 'so the clip does not turn the entity. Write true to turn the entity by the clip, or remove it.' },
  inPlace: { code: 'invalid-in-place', reason: 'so the clip plays as it was made. Write true to play it in place, or remove it.' },
} as const

/** The root options of each clip override that sets one; `ignored` marks an `inPlace` beside a `rootMotion` that is true. */
function rootMotionEntries(props: Record<string, unknown>) {
  const fields: RootOption[] = ['rootMotion', 'rootTurn', 'inPlace']
  return Object.entries(objectRecord(props.clips)).flatMap(([name, override]) => {
    const record = objectRecord(override)
    const ignored = (field: RootOption): boolean => field === 'inPlace' && record.rootMotion === true
    return fields.filter((field) => Object.hasOwn(record, field)).map((field) => ({ name, field, value: record[field], ignored: ignored(field) }))
  })
}

/**
 * `invalid-root-motion`, `invalid-root-turn` or `invalid-in-place` for a
 * non-boolean option, and `in-place-ignored` for an `inPlace` beside
 * `rootMotion: true`. The runtime ignores both. Needs no glTF file.
 */
export function validateRootMotionValues(props: Record<string, unknown>, { file, ref, context }: RootMotionScope): void {
  for (const { name, field, value, ignored } of rootMotionEntries(props)) {
    const path = `clips.${name}.${field}`
    if (typeof value !== 'boolean') {
      const { code, reason } = INVALID_VALUE[field]
      add(context, 'error', code, `Animator on "${ref}": ${path} must be true or false; got ${JSON.stringify(value)}, ${reason}`, file, `${ref}:Animator.${path}`)
    } else if (value && ignored) {
      add(context, 'warning', 'in-place-ignored', `Animator on "${ref}": ${path} is ignored, because clips.${name}.rootMotion is true and moves the entity by the clip. Remove inPlace, or rootMotion.`, file, `${ref}:Animator.${path}`)
    }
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
 * Warns when a marked clip cannot travel or turn: the Model has no skeleton
 * or the selected joint has no track of the requested kind. No judgment on
 * unknown files, missing clips or blend-level overrides.
 */
export function validateRootMotionClips(props: Record<string, unknown>, { model, clips }: RootMotionFile, { file, ref, context }: RootMotionScope): void {
  if (!model) return
  for (const { name, field, value, ignored } of rootMotionEntries(props)) {
    if (value !== true || ignored || !clips.has(name)) continue
    if (field === 'rootTurn') validateTurn(name, model, { file, ref, context })
    else validateHeld({ name, field }, model, { file, ref, context })
  }
}

/** What an option that holds the root on x and z is reported as when it has nothing to hold. */
const NOTHING_HELD = {
  rootMotion: { skeleton: 'root-motion-without-skeleton', track: 'root-motion-without-root-track', then: 'plays in place' },
  inPlace: { skeleton: 'in-place-without-skeleton', track: 'in-place-without-root-track', then: 'plays as it was made' },
} as const

function validateHeld({ name, field }: { name: string; field: keyof typeof NOTHING_HELD }, model: ModelRootMotion, { file, ref, context }: RootMotionScope): void {
  const path = `${ref}:Animator.clips.${name}.${field}`
  const subject = `Animator on "${ref}": clips.${name}.${field} is true, but`
  const { skeleton, track, then } = NOTHING_HELD[field]
  if (model.rootBone === null) {
    add(context, 'warning', skeleton, `${subject} the Model's file has no skeleton, so clip "${name}" ${then}. Remove ${field}, or use a skinned model.`, file, path)
  } else if (!model.rootTracks.has(name)) {
    add(context, 'warning', track, `${subject} clip "${name}" never moves the root bone "${model.rootBone}" (it has no position track on it), so it ${then}. Remove ${field}, or pick a clip that travels.`, file, path)
  }
}

function validateTurn(name: string, model: ModelRootMotion, { file, ref, context }: RootMotionScope): void {
  const path = `${ref}:Animator.clips.${name}.rootTurn`
  const subject = `Animator on "${ref}": clips.${name}.rootTurn is true, but`
  if (model.rootBone === null) {
    add(context, 'warning', 'root-turn-without-skeleton', `${subject} the Model's file has no skeleton, so clip "${name}" does not turn the entity. Remove rootTurn, or use a skinned model.`, file, path)
  } else if (!model.turnTracks.has(name)) {
    add(context, 'warning', 'root-turn-without-root-track', `${subject} clip "${name}" has no rotation track on the root bone "${model.rootBone}", so it does not turn the entity. Remove rootTurn, or pick a clip that turns the root.`, file, path)
  }
}
