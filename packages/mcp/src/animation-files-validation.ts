// An Animator's `animationFiles` (issue #441), read from the glTF documents
// alone: the clips they add to its Model's own, joined as the engine's
// animator-files.ts joins them, and what is wrong with each file.
import { gltfClipNames, gltfNodeName } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { nodeNames } from './glb-document.js'
import { isIndex, listOf, type ModelRootMotion } from './root-motion-validation.js'
import { add, type ValidationContext } from './validation-context.js'

/** The nodes one clip of a model file moves, by the names three gives them (`node <index>` for one the file does not name). */
export interface ClipTracks {
  readonly nodes: ReadonlySet<string>
  /** Those of them it has a position track on. */
  readonly translated: ReadonlySet<string>
}

function clipTracks(animation: unknown, nameOf: (node: number) => string): ClipTracks {
  const nodes = new Set<string>()
  const translated = new Set<string>()
  for (const channel of listOf(objectRecord(animation).channels)) {
    const { node, path } = objectRecord(objectRecord(channel).target)
    if (!isIndex(node)) continue
    nodes.add(nameOf(node))
    if (path === 'translation') translated.add(nameOf(node))
  }
  return { nodes, translated }
}

/** The tracks of each clip of one glTF document, by clip name; the first of two clips with one name is the one an animation file plays. */
function documentTracks(document: Record<string, unknown>): ReadonlyMap<string, ClipTracks> {
  const nodes = listOf(document.nodes).map(objectRecord)
  const nameOf = (node: number): string => {
    const name = nodes[node]?.name
    return typeof name === 'string' && name ? gltfNodeName(name) : `node ${node}`
  }
  const animations = listOf(document.animations)
  const clips = new Map<string, ClipTracks>()
  for (const [index, name] of gltfClipNames(document).entries()) {
    if (!clips.has(name)) clips.set(name, clipTracks(animations[index], nameOf))
  }
  return clips
}

/** The clips of every readable model file and what each moves, by the keys `projectModelDocuments` reads them under. */
export function projectModelTracks(documents: ReadonlyMap<string, Record<string, unknown>>): ReadonlyMap<string, ReadonlyMap<string, ClipTracks>> {
  return new Map([...documents].map(([key, document]) => [key, documentTracks(document)]))
}

/** What joining an Animator's files reads of the project's model files. */
export type ModelFacts = Pick<ValidationContext, 'modelClips' | 'modelNodes' | 'modelTracks' | 'modelRootMotion'>

/** The files an Animator's `animationFiles` lists, in order, as the runtime reads them: what is not a file's text is left out. */
export function animationFilesOf(props: Record<string, unknown>): string[] {
  return listOf(props.animationFiles).filter((file): file is string => typeof file === 'string' && file !== '')
}

/** One readable animation file, judged against the Model and the files before it. */
interface JudgedFile {
  readonly file: string
  /** Whether a clip of it moves a node the Model has; a file with none was made for another skeleton and adds nothing. */
  readonly fits: boolean
  /** The clips it adds, by name. */
  readonly added: ReadonlyMap<string, ClipTracks>
  /** Its clips whose name is taken, and the file that has it. */
  readonly shadowed: ReadonlyMap<string, string>
}

const bonesOf = (src: string, facts: ModelFacts): ReadonlySet<string> => new Set(nodeNames(facts.modelNodes.get(src) ?? []))

function judgeFiles(src: string, files: readonly string[], facts: ModelFacts): JudgedFile[] {
  const bones = bonesOf(src, facts)
  /** The file each name plays from. */
  const owners = new Map((facts.modelClips.get(src) ?? []).map((clip) => [clip, src]))
  return files.flatMap((file) => {
    const tracks = facts.modelTracks.get(file)
    if (!tracks) return []
    const fits = [...tracks.values()].some(({ nodes }) => [...nodes].some((node) => bones.has(node)))
    const clips = fits ? [...tracks] : []
    const added = new Map(clips.filter(([clip]) => !owners.has(clip)))
    const shadowed = new Map(clips.filter(([clip]) => owners.has(clip)).map(([clip]) => [clip, owners.get(clip) ?? src]))
    for (const clip of added.keys()) owners.set(clip, file)
    return [{ file, fits, added, shadowed }]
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
export function joinedClips(src: string, files: readonly string[], facts: ModelFacts): JoinedClips | undefined {
  const own = facts.modelClips.get(src)
  if (!own || files.some((file) => !facts.modelTracks.has(file))) return undefined
  const added = judgeFiles(src, files, facts).flatMap((judged) => [...judged.added])
  const model = facts.modelRootMotion.get(src)
  const root = model?.rootBone ?? undefined
  const moving = added.filter(([, { translated }]) => root !== undefined && translated.has(root)).map(([clip]) => clip)
  return {
    clips: new Set([...own, ...added.map(([clip]) => clip)]),
    rootMotion: model && { rootBone: model.rootBone, rootTracks: new Set([...model.rootTracks, ...moving]) },
  }
}

/** Where an Animator's files are checked: the file findings cite, its carrier (a prefab ref or a scene entity's name) and the context they join. */
interface AnimationFilesScope {
  readonly file: string
  readonly ref: string
  readonly context: ValidationContext
}

/**
 * What is wrong with each animation file of an Animator, one finding of a kind
 * per file. `animation-file-skeleton-mismatch` (an error): no clip of it moves
 * a node of the Model, so it adds none. `animation-clip-shadowed`: clips whose
 * name the Model or an earlier file has, which never play.
 * `animation-file-missing-bones`: clips that move nodes the Model lacks and
 * play on the rest. Nothing is said here of a file whose clips are unknown,
 * nor judged against a Model that is: one the project does not have is
 * `missing-model`'s business, and one it has but cannot be parsed is not
 * reported, as for a Model.
 */
export function validateAnimationFiles(src: string, files: readonly string[], { file: carrier, ref, context }: AnimationFilesScope): void {
  if (!context.modelNodes.has(src)) return
  const bones = bonesOf(src, context)
  const field = `${ref}:Animator.animationFiles`
  for (const { file, fits, added, shadowed } of judgeFiles(src, files, context)) {
    const subject = `Animator on "${ref}": animation file "${file}"`
    if (!fits) {
      add(context, 'error', 'animation-file-skeleton-mismatch', `${subject} has no clip that moves a node of "${src}", so none of its clips plays. Use a file whose bones have the Model's names.`, carrier, field)
    }
    if (shadowed.size > 0) {
      const names = [...shadowed].map(([clip, owner]) => `"${clip}" (from "${owner}")`).join(', ')
      add(context, 'warning', 'animation-clip-shadowed', `${subject} has clips that never play, because a file before it has the name: ${names}.`, carrier, field)
    }
    const partial = [...added].map(([clip, { nodes }]) => ({ clip, missing: [...nodes].filter((node) => !bones.has(node)) })).filter(({ missing }) => missing.length > 0)
    if (partial.length > 0) {
      const missing = [...new Set(partial.flatMap((each) => each.missing))].join(', ')
      const clips = partial.map(({ clip }) => `"${clip}"`).join(', ')
      add(context, 'warning', 'animation-file-missing-bones', `${subject} moves bones that "${src}" does not have: ${missing}. These clips play only on the bones it has: ${clips}.`, carrier, field)
    }
  }
}
