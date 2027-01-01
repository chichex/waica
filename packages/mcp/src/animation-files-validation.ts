// An Animator's `animationFiles` (issue #441), read from the glTF documents
// alone: the clips they add to its Model's own, joined as the engine's
// animator-files.ts joins them, once their bone maps convert them (issue #449)
// and under the names their entries give (issue #558), and what is wrong with
// each file.
import { animationClipNames, boneMapOf, boneMapPairs, gltfClipNames, gltfJoints, gltfNodeName, gltfSceneNodeIndices, pairBones, type BoneMapPairs, type GltfNode } from '@waica/engine'
import { pairableNodes, type AnimationFileEntry, type AnimationFilesScope } from './bone-map-validation.js'
import { objectRecord } from './component-metadata.js'
import { isIndex, listOf, nodeNames } from './glb-document.js'
import { namedRootMotion, type ModelRootMotion, type NamedRootMotion, type ProjectModelRoot } from './root-motion-validation.js'
import { add, type ValidationContext } from './validation-context.js'

/** The nodes one clip of a model file moves, by the names three gives them (`node <index>` for one the file does not name). */
interface TrackNames {
  readonly nodes: ReadonlySet<string>
  /** Those of them it has a position track on. */
  readonly translated: ReadonlySet<string>
  /** Those of them it has a rotation track on. */
  readonly turned: ReadonlySet<string>
}

export interface ClipTracks {
  /** The normalized names the existing skeleton checks use. */
  readonly normalized: TrackNames
  /** The unique names that actually bind, used for direct files and root extraction. */
  readonly bindings: TrackNames
}

function clipTracks(animation: unknown, nameOf: (node: number) => string): TrackNames {
  const nodes = new Set<string>()
  const translated = new Set<string>()
  const turned = new Set<string>()
  for (const channel of listOf(objectRecord(animation).channels)) {
    const { node, path } = objectRecord(objectRecord(channel).target)
    if (!isIndex(node)) continue
    nodes.add(nameOf(node))
    if (path === 'translation') translated.add(nameOf(node))
    if (path === 'rotation') turned.add(nameOf(node))
  }
  return { nodes, translated, turned }
}

/** The tracks of each clip of one glTF document, by clip name; the first of two clips with one name is the one an animation file plays. */
function documentTracks({ document, bindings }: ProjectModelRoot): ReadonlyMap<string, ClipTracks> {
  const nodes = listOf(document.nodes).map(objectRecord)
  const nameOf = (node: number): string => {
    const name = nodes[node]?.name
    return typeof name === 'string' && name ? gltfNodeName(name) : `node ${node}`
  }
  const animations = listOf(document.animations)
  const clips = new Map<string, ClipTracks>()
  for (const [index, name] of gltfClipNames(document).entries()) {
    if (!clips.has(name)) clips.set(name, {
      normalized: clipTracks(animations[index], nameOf),
      bindings: clipTracks(animations[index], (node) => bindings.get(node) || `node ${node}`),
    })
  }
  return clips
}

/** The clips of every readable model file and what each moves, by the keys `projectModelDocuments` reads them under. */
export function projectModelTracks(models: ReadonlyMap<string, ProjectModelRoot>): ReadonlyMap<string, ReadonlyMap<string, ClipTracks>> {
  return new Map([...models].map(([key, model]) => [key, documentTracks(model)]))
}

/** What joining an Animator's files reads of the project: its model files and its bone maps. */
export type ModelFacts = Pick<ValidationContext, 'modelClips' | 'modelNodes' | 'modelBones' | 'modelTracks' | 'modelRootMotion' | 'boneMaps'>

/** One clip of an animation file as the Model plays it. */
interface FittedClip {
  /** Whether it moves a node of the Model. */
  readonly fits: boolean
  /** Whether it has a position or rotation track on the Model's root bone. */
  readonly travels: boolean
  readonly turns: boolean
  /** The nodes it moves that move none of the Model's, by the file's names. */
  readonly missing: readonly string[]
}

/** One readable animation file, judged against the Model and the files before it. */
interface JudgedFile {
  readonly file: string
  /** Whether a clip of it moves a node the Model has; a file with none was made for another skeleton and adds nothing. */
  readonly fits: boolean
  /** The clips it adds, by name. */
  readonly added: ReadonlyMap<string, FittedClip>
  /** Its clips whose name is taken, and the file that has it. */
  readonly shadowed: ReadonlyMap<string, string>
  /** The `as` of its entry that names none of its clips, because it has several. */
  readonly ignoredName: string | undefined
}

/** The names of a tree's nodes that are in `paired` or hold one that is: the movement of any of them reaches a paired one. */
function drivingNodes(roots: readonly GltfNode[], paired: ReadonlySet<string>): ReadonlySet<string> {
  const driving = new Set<string>()
  const ordered: GltfNode[] = [...roots]
  for (const node of ordered) for (const child of node.children) ordered.push(child)
  const reaching = new Set<GltfNode>()
  for (const node of ordered.reverse()) {
    const name = gltfNodeName(node.name)
    if (!paired.has(name) && !node.children.some((child) => reaching.has(child))) continue
    reaching.add(node)
    driving.add(name)
  }
  return driving
}

/** What converting a file by a bone map takes from it, as the engine's retarget-clip.ts does. */
interface Conversion {
  /** The file's nodes whose movement reaches the Model: the paired ones and, when it has a skeleton, what they hang from. */
  readonly reaching: ReadonlySet<string>
  /** The hips that have a pair: every converted clip that plays then has a track on them and their top joint. */
  readonly hips: string | undefined
  readonly pairs: ReadonlyMap<string, string>
  /** Whether it takes the turns alone, as for a Model of rigid pieces, which has no skeleton. */
  readonly turnsOnly: boolean
}

/** The names that bind in the loaded scene, optionally limited to joints. */
function sceneBindings(model: ProjectModelRoot, jointsOnly = false): ReadonlySet<string> {
  const joints = jointsOnly ? gltfJoints(model.document) : null
  const names = new Set<string>()
  for (const id of gltfSceneNodeIndices(model.document)) {
    const binding = model.bindings.get(id)
    if (binding && (!joints || joints.has(id))) names.add(binding)
  }
  return names
}

/** As with drivingNodes, but keyed by binding names so colliding nodes stay distinct. */
function drivingBindings(model: ProjectModelRoot, paired: ReadonlySet<string>): ReadonlySet<string> {
  const ancestors = new Set<number>()
  const driving = new Set<string>()
  for (const id of [...gltfSceneNodeIndices(model.document)].reverse()) {
    const binding = model.bindings.get(id)
    if (!ancestors.has(id) && (!binding || !paired.has(binding))) continue
    const parent = model.parents.get(id)
    if (parent !== undefined) ancestors.add(parent)
    if (binding) driving.add(binding)
  }
  return driving
}

interface ConversionNodes {
  readonly model: ReadonlySet<string>
  readonly file: ReadonlySet<string>
  readonly turnsOnly: boolean
  readonly driving: (paired: ReadonlySet<string>) => ReadonlySet<string>
}

function conversionNodes({ src, file }: { src: string; file: string }, facts: ModelFacts): ConversionNodes {
  const roots = facts.modelNodes.get(file) ?? []
  return { model: pairableNodes(src, facts), file: new Set(nodeNames(roots)), turnsOnly: !facts.modelBones.get(src)?.size, driving: (paired) => drivingNodes(roots, paired) }
}

function conversionOf(map: BoneMapPairs, { model, file, driving, turnsOnly }: ConversionNodes): Conversion {
  const pairs = pairBones(map, model, file)
  const paired = new Set(pairs.values())
  const hips = !turnsOnly && pairs.has(map.hips) ? map.hips : undefined
  return { reaching: turnsOnly ? paired : driving(paired), hips, pairs, turnsOnly }
}

/** Binding names matter to extraction, but must not change which clips the validator joins. */
function boundConversionOf(map: BoneMapPairs, { src, file }: { src: string; file: string }, facts: ModelFacts): Conversion | undefined {
  const target = facts.modelRootMotion.get(src)
  const source = facts.modelRootMotion.get(file)
  if (!target || !source) return undefined
  return conversionOf(map, {
    model: sceneBindings(target, true), file: sceneBindings(source), turnsOnly: false,
    driving: (paired) => drivingBindings(source, paired),
  })
}

interface AnimatorFiles {
  readonly src: string
  readonly files: readonly AnimationFileEntry[]
  readonly rootBone?: unknown
}

function movesNamedRoot(track: TrackNames, named: NamedRootMotion, conversion: Conversion | undefined): boolean {
  if (!conversion) return named.binding !== undefined && track.translated.has(named.binding)
  const { hips, reaching } = conversion
  return hips !== undefined && named.mappedHips.has(hips) && [...track.nodes].some((node) => reaching.has(node))
}

/** Whether a playable clip has a position track on the resolved joint after any conversion. */
function movesRoot(tracks: ClipTracks, { root, named, conversion, boundConversion }: RootTracksContext): boolean {
  if (named) return movesNamedRoot(tracks.bindings, named, boundConversion)
  if (conversion) return conversion.hips !== undefined
  return root !== undefined && tracks.normalized.translated.has(root)
}

/** Converted clips emit a quaternion track for each paired Model joint when any track drives the conversion. */
function turnsRoot(tracks: TrackNames, { binding, boundConversion }: RootTracksContext): boolean {
  if (!binding) return false
  if (!boundConversion) return tracks.turned.has(binding)
  return boundConversion.pairs.has(binding) && [...tracks.nodes].some((node) => boundConversion.reaching.has(node))
}

interface RootTracksContext {
  readonly binding: string | undefined
  readonly root: string | undefined
  readonly named: NamedRootMotion | undefined
  readonly conversion: Conversion | undefined
  readonly boundConversion: Conversion | undefined
}

function fitClip(tracks: ClipTracks, bones: ReadonlySet<string>, context: RootTracksContext): FittedClip {
  const { conversion } = context
  const { nodes, turned } = conversion ? tracks.normalized : tracks.bindings
  const reaches = (node: string): boolean => (conversion?.reaching ?? bones).has(node) && (!conversion?.turnsOnly || turned.has(node))
  const missing = [...nodes].filter((node) => !reaches(node))
  const fits = missing.length < nodes.size
  const travels = (fits || context.named !== undefined) && movesRoot(tracks, context)
  return { fits, missing, travels, turns: turnsRoot(tracks.bindings, context) }
}

/** A file's clips under the names the Animator plays them, by the engine's rule over every clip it has: `tracks` joins the ones that share a name. */
function namedTracks(tracks: ReadonlyMap<string, ClipTracks>, clips: readonly string[], as: unknown): [string, ClipTracks][] {
  const names = animationClipNames(clips, as)
  return [...tracks].map(([clip, each]) => [names[clips.indexOf(clip)] ?? clip, each])
}

/** The `as` that a file with several clips leaves unused. */
function unusedName(clips: readonly string[], as: unknown): string | undefined {
  return clips.length > 1 && typeof as === 'string' && as !== '' ? as : undefined
}

function judgeFiles({ src, files }: AnimatorFiles, facts: ModelFacts, named?: NamedRootMotion): JudgedFile[] {
  const model = facts.modelRootMotion.get(src)
  // Include loader suffixes for direct files without removing existing name matches.
  const bones = new Set([...nodeNames(facts.modelNodes.get(src) ?? []), ...(model ? sceneBindings(model) : [])])
  const root = model?.automatic?.rootBone ?? undefined
  const binding = named ? named.binding : model?.automatic?.binding
  /** The file each name plays from. */
  const owners = new Map((facts.modelClips.get(src) ?? []).map((clip) => [clip, src]))
  return files.flatMap(({ file, boneMap, as }) => {
    const loaded = facts.modelTracks.get(file)
    if (!loaded) return []
    const own = facts.modelClips.get(file) ?? []
    const map = boneMapOf(boneMap, facts.boneMaps)
    const pairs = map && boneMapPairs(map)
    const conversion = pairs && conversionOf(pairs, conversionNodes({ src, file }, facts))
    const boundConversion = binding && pairs ? boundConversionOf(pairs, { src, file }, facts) : undefined
    const travel = { binding, root, named, conversion, boundConversion }
    const fitted = namedTracks(loaded, own, as).map(([clip, tracks]): [string, FittedClip] => [clip, fitClip(tracks, bones, travel)])
    const fits = fitted.some(([, clip]) => clip.fits)
    const clips = fits ? fitted : []
    const added = new Map(clips.filter(([clip]) => !owners.has(clip)))
    const shadowed = new Map(clips.filter(([clip]) => owners.has(clip)).map(([clip]) => [clip, owners.get(clip) ?? src]))
    for (const clip of added.keys()) owners.set(clip, file)
    return [{ file, fits, added, shadowed, ignoredName: fits ? unusedName(own, as) : undefined }]
  })
}

/** What an Animator's Model and animation files give it to play. */
export interface JoinedClips {
  /** The Model's own clips, then the ones each file adds. */
  readonly clips: ReadonlySet<string>
  /** The Model's root bone and every one of `clips` that moves it, whichever file it comes from; undefined when unknown. */
  readonly rootMotion: ModelRootMotion | undefined
}

/**
 * The clips an Animator can play from its Model's file and its animation
 * files, the Model's first and then in list order, each name once; undefined
 * while one of the files is absent or unreadable, since a name could be there.
 */
export function joinedClips(spec: AnimatorFiles, facts: ModelFacts): JoinedClips | undefined {
  const { src, files, rootBone } = spec
  const own = facts.modelClips.get(src)
  if (!own || files.some(({ file }) => !facts.modelTracks.has(file))) return undefined
  const model = facts.modelRootMotion.get(src)
  const named = namedRootMotion(model, rootBone)
  const root = rootBone === undefined || rootBone === '' ? model?.automatic : named
  const added = judgeFiles(spec, facts, named).flatMap((judged) => [...judged.added])
  const moving = added.filter(([, { travels }]) => travels).map(([clip]) => clip)
  const turning = added.filter(([, { turns }]) => turns).map(([clip]) => clip)
  return {
    clips: new Set([...own, ...added.map(([clip]) => clip)]),
    rootMotion: root ? { ...root, rootTracks: new Set([...root.rootTracks, ...moving]), turnTracks: new Set([...root.turnTracks, ...turning]) } : undefined,
  }
}

/**
 * What is wrong with each animation file of an Animator, one finding of a kind
 * per file, once its bone map converted it. `animation-file-skeleton-mismatch`
 * (an error): no clip of it moves a node of the Model, so it adds none.
 * `animation-clip-shadowed`: clips whose name the Model or an earlier file has,
 * which never play. `animation-file-missing-bones`: clips that move nodes with
 * no counterpart in the Model and play on the rest. `animation-clip-name-ignored`:
 * an `as` on a file with several clips, which keep their names. Nothing is said here of a
 * file whose clips are unknown, nor judged against a Model that is: one the
 * project does not have is `missing-model`'s business, and one it has but
 * cannot be parsed is not reported, as for a Model.
 */
export function validateAnimationFiles(spec: AnimatorFiles, { file: carrier, ref, context }: AnimationFilesScope): void {
  const { src } = spec
  if (!context.modelNodes.has(src)) return
  // Compatibility and clip ownership are independent of rootBone, including on prefab instances.
  const field = `${ref}:Animator.animationFiles`
  for (const { file, fits, added, shadowed, ignoredName } of judgeFiles(spec, context)) {
    const subject = `Animator on "${ref}": animation file "${file}"`
    if (ignoredName !== undefined) {
      add(context, 'warning', 'animation-clip-name-ignored', `${subject} has several clips, so the "as" of its entry, "${ignoredName}", names none of them and they keep their names. Give "as" only to a file with exactly one clip.`, carrier, field)
    }
    if (!fits) {
      add(context, 'error', 'animation-file-skeleton-mismatch', `${subject} has no clip that moves a node of "${src}", so none of its clips plays. Use a file whose bones have the Model's names, or say which bone is which in a map of boneMaps in src/game.json and name it in the entry: { "file": "${file}", "boneMap": <name> }.`, carrier, field)
    }
    if (shadowed.size > 0) {
      const names = [...shadowed].map(([clip, owner]) => `"${clip}" (from "${owner}")`).join(', ')
      add(context, 'warning', 'animation-clip-shadowed', `${subject} has clips that never play, because a file before it has the name: ${names}.`, carrier, field)
    }
    const partial = [...added].filter(([, { missing }]) => missing.length > 0)
    if (partial.length > 0) {
      const missing = [...new Set(partial.flatMap(([, clip]) => clip.missing))].join(', ')
      const clips = partial.map(([clip]) => `"${clip}"`).join(', ')
      add(context, 'warning', 'animation-file-missing-bones', `${subject} moves bones with no counterpart in "${src}": ${missing}. These clips play only on the rest: ${clips}.`, carrier, field)
    }
  }
}
