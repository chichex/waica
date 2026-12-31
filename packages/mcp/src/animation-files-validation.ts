// An Animator's `animationFiles` (issue #441), read from the glTF documents
// alone: the clips they add to its Model's own, joined as the engine's
// animator-files.ts joins them, once their bone maps convert them (issue #449),
// and what is wrong with each file.
import { boneMapOf, boneMapPairs, gltfClipNames, gltfNodeName, pairBones, type BoneMapPairs, type GltfNode } from '@waica/engine'
import { pairableNodes, type AnimationFileEntry, type AnimationFilesScope } from './bone-map-validation.js'
import { objectRecord } from './component-metadata.js'
import { nodeNames } from './glb-document.js'
import { isIndex, listOf, type ModelRootMotion } from './root-motion-validation.js'
import { add, type ValidationContext } from './validation-context.js'

/** The nodes one clip of a model file moves, by the names three gives them (`node <index>` for one the file does not name). */
export interface ClipTracks {
  readonly nodes: ReadonlySet<string>
  /** Those of them it has a position track on. */
  readonly translated: ReadonlySet<string>
  /** Those of them it has a rotation track on. */
  readonly turned: ReadonlySet<string>
}

function clipTracks(animation: unknown, nameOf: (node: number) => string): ClipTracks {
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

/** What joining an Animator's files reads of the project: its model files and its bone maps. */
export type ModelFacts = Pick<ValidationContext, 'modelClips' | 'modelNodes' | 'modelBones' | 'modelTracks' | 'modelRootMotion' | 'boneMaps'>

/** One clip of an animation file as the Model plays it. */
interface FittedClip {
  /** Whether it moves a node of the Model. */
  readonly fits: boolean
  /** Whether it has a position track on the Model's root bone. */
  readonly travels: boolean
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
}

const bonesOf = (src: string, facts: ModelFacts): ReadonlySet<string> => new Set(nodeNames(facts.modelNodes.get(src) ?? []))

/** The names of a tree's nodes that are in `paired` or hold one that is: the movement of any of them reaches a paired one. */
function drivingNodes(roots: readonly GltfNode[], paired: ReadonlySet<string>): ReadonlySet<string> {
  const driving = new Set<string>()
  const drives = (node: GltfNode): boolean => {
    const name = gltfNodeName(node.name)
    const below = node.children.filter((child) => drives(child))
    if (below.length === 0 && !paired.has(name)) return false
    driving.add(name)
    return true
  }
  for (const root of roots) drives(root)
  return driving
}

/** What converting a file by a bone map takes from it, as the engine's retarget-clip.ts does. */
interface Conversion {
  /** The file's nodes whose movement reaches the Model: the paired ones and, when it has a skeleton, what they hang from. */
  readonly reaching: ReadonlySet<string>
  /** Whether the hips have a pair: every clip that plays then has a position track on the Model's root bone. */
  readonly movesHips: boolean
  /** Whether it takes the turns alone, as for a Model of rigid pieces, which has no skeleton. */
  readonly turnsOnly: boolean
}

function conversionOf(map: BoneMapPairs, { src, file }: { src: string; file: string }, facts: ModelFacts): Conversion {
  const roots = facts.modelNodes.get(file) ?? []
  const pairs = pairBones(map, pairableNodes(src, facts), new Set(nodeNames(roots)))
  const paired = new Set(pairs.values())
  const turnsOnly = !facts.modelBones.get(src)?.size
  return { reaching: turnsOnly ? paired : drivingNodes(roots, paired), movesHips: !turnsOnly && pairs.has(map.hips), turnsOnly }
}

function judgeFiles(src: string, files: readonly AnimationFileEntry[], facts: ModelFacts): JudgedFile[] {
  const bones = bonesOf(src, facts)
  const root = facts.modelRootMotion.get(src)?.rootBone ?? undefined
  /** The file each name plays from. */
  const owners = new Map((facts.modelClips.get(src) ?? []).map((clip) => [clip, src]))
  return files.flatMap(({ file, boneMap }) => {
    const loaded = facts.modelTracks.get(file)
    if (!loaded) return []
    const map = boneMapOf(boneMap, facts.boneMaps)
    const conversion = map && conversionOf(boneMapPairs(map), { src, file }, facts)
    const fitted = [...loaded].map(([clip, { nodes, translated, turned }]): [string, FittedClip] => {
      const reaches = (node: string): boolean => (conversion?.reaching ?? bones).has(node) && (!conversion?.turnsOnly || turned.has(node))
      const missing = [...nodes].filter((node) => !reaches(node))
      const plays = missing.length < nodes.size
      return [clip, { fits: plays, missing, travels: conversion ? plays && conversion.movesHips : root !== undefined && translated.has(root) }]
    })
    const fits = fitted.some(([, clip]) => clip.fits)
    const clips = fits ? fitted : []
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
export function joinedClips(src: string, files: readonly AnimationFileEntry[], facts: ModelFacts): JoinedClips | undefined {
  const own = facts.modelClips.get(src)
  if (!own || files.some(({ file }) => !facts.modelTracks.has(file))) return undefined
  const added = judgeFiles(src, files, facts).flatMap((judged) => [...judged.added])
  const model = facts.modelRootMotion.get(src)
  const moving = added.filter(([, { travels }]) => travels).map(([clip]) => clip)
  return {
    clips: new Set([...own, ...added.map(([clip]) => clip)]),
    rootMotion: model && { rootBone: model.rootBone, rootTracks: new Set([...model.rootTracks, ...moving]) },
  }
}

/**
 * What is wrong with each animation file of an Animator, one finding of a kind
 * per file, once its bone map converted it. `animation-file-skeleton-mismatch`
 * (an error): no clip of it moves a node of the Model, so it adds none.
 * `animation-clip-shadowed`: clips whose name the Model or an earlier file has,
 * which never play. `animation-file-missing-bones`: clips that move nodes with
 * no counterpart in the Model and play on the rest. Nothing is said here of a
 * file whose clips are unknown, nor judged against a Model that is: one the
 * project does not have is `missing-model`'s business, and one it has but
 * cannot be parsed is not reported, as for a Model.
 */
export function validateAnimationFiles(src: string, files: readonly AnimationFileEntry[], { file: carrier, ref, context }: AnimationFilesScope): void {
  if (!context.modelNodes.has(src)) return
  const field = `${ref}:Animator.animationFiles`
  for (const { file, fits, added, shadowed } of judgeFiles(src, files, context)) {
    const subject = `Animator on "${ref}": animation file "${file}"`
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
