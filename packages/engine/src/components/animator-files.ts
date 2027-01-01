// The clips an Animator plays from other glb files (issue #441): animation
// files made for the same skeleton, which is to say with bones of the same
// names, or for another one with a bone map that pairs them (issue #449). They
// join the Model's own clips in one list. Keep which clips were converted so
// root motion can follow the planar travel that conversion put above the hips.
// An entry can give the clip of its file another name (issue #558).
import * as THREE from 'three/webgpu'
import type { AssetLoader } from '../assets/asset-loader.js'
import { animationClipNames, boneMapOf, gltfNodeName, type BoneMap } from '../assets/glb-document.js'
import type { ClipsHandle, ModelHandle } from '../assets/model-cache.js'
import { reportRejection } from '../report-rejection.js'

/** An entry of `Animator.animationFiles` written as an object: a file made for another skeleton (issue #449), one that names its clip (issue #558), or both. */
export interface MappedAnimationFile {
  file: string
  /** The name of one of the project's bone maps (`SceneRegistry.boneMaps`), or a map itself; without one the clips play as they are. */
  boneMap?: string | BoneMap
  /** The name the file's clip plays under, in place of the one inside the file. Only for a file with exactly one clip: in any other the clips keep their names. */
  as?: string
}

/** One entry of `animationFiles`, read. */
export interface AnimationFileSource {
  readonly url: string
  /** The bone map that turns its clips into the Model's, unchecked; undefined plays them as they are. */
  readonly boneMap: Readonly<Record<string, unknown>> | undefined
  /** The name its clip takes; undefined leaves it its own. */
  readonly as: string | undefined
}

/** One animation file of an Animator: its entry, and the clips the cache hands out for it. */
export interface AnimationFile extends ClipsHandle, AnimationFileSource {}

/** Warns once per key. */
type Warn = (key: string, message: string) => void

/** An entry's fields as authored, whatever their types: text is a file with no map and no name. */
function authoredEntry(entry: unknown): { file?: unknown; boneMap?: unknown; as?: unknown } {
  if (typeof entry === 'string') return { file: entry }
  return typeof entry === 'object' && entry !== null ? entry : {}
}

/** The bone map an entry asks for; one that is not there warns, and the file plays with none. */
function readBoneMap(boneMap: unknown, maps: unknown, warn: Warn): AnimationFileSource['boneMap'] {
  if (boneMap === undefined) return undefined
  const map = boneMapOf(boneMap, maps)
  if (!map) {
    const name = JSON.stringify(boneMap)
    warn(`boneMap:${name}`, `no bone map ${name}: it must be one of boneMaps in src/game.json, which src/main.ts passes on in its registry (boneMaps: settings.boneMaps); its file plays without one`)
  }
  return map
}

/**
 * The files an authored `animationFiles` lists, in order, each with its `as`
 * and the bone map it names among `maps` (the registry's `boneMaps`). JSON props arrive
 * unchecked: a value that is not a list holds none, and an entry that names no
 * file is left out; either way it warns.
 */
export function animationFileSources(files: unknown, maps: unknown, warn: Warn): AnimationFileSource[] {
  const entries: unknown[] = Array.isArray(files) ? files : []
  const sources = entries.map(authoredEntry).flatMap(({ file, boneMap, as }) =>
    typeof file === 'string' && file !== ''
      ? [{ url: file, boneMap: readBoneMap(boneMap, maps, warn), as: typeof as === 'string' && as !== '' ? as : undefined }]
      : [],
  )
  if (!Array.isArray(files) || sources.length < entries.length) {
    warn('animationFiles', 'animationFiles must be a list of model files; anything else in it is ignored')
  }
  return sources
}

/** Whether two entries read are the same file under the same name through the same bone map, by its content: code may write an equal map again. */
export function sameSource(a: AnimationFileSource, b: AnimationFileSource | undefined): boolean {
  return a.url === b?.url && a.as === b.as && (a.boneMap === b.boneMap || JSON.stringify(a.boneMap) === JSON.stringify(b.boneMap))
}

/** The latest authored file selection and the in-flight build it may have started. */
export class AnimatorFiles {
  private observed: readonly AnimationFileSource[] = []
  private request: readonly AnimationFile[] | null = null

  load(sources: readonly AnimationFileSource[], assets: Pick<AssetLoader, 'clips'>): readonly AnimationFile[] {
    this.observed = sources
    return (this.request = sources.map((source) => ({ ...source, ...assets.clips(source.url) })))
  }

  changed(sources: readonly AnimationFileSource[]): boolean {
    return sources.length !== this.observed.length || sources.some((source, index) => !sameSource(source, this.observed[index]))
  }

  isLatest(files: readonly AnimationFile[]): boolean {
    return files === this.request
  }

  /** Abandon a build without treating the abandoned selection as a new edit on the next step. */
  ignore(sources: readonly AnimationFileSource[] = []): void {
    this.observed = sources
    this.request = null
  }
}

/** The loaded file as the Model plays it: itself, or with its clips converted by its bone map (issue #449). */
export function fileForModel(file: AnimationFile, model: string, { assets, warn }: { assets: Pick<AssetLoader, 'retargetedClips'>; warn: Warn }): AnimationFile {
  if (!file.boneMap) return file
  const { clips, issues } = assets.retargetedClips({ model, file: file.url, boneMap: file.boneMap })
  for (const issue of issues) warn(`boneMap:${file.url}:${issue}`, `animation file "${file.url}": its bone map ${issue}`)
  return { ...file, animations: clips }
}

/**
 * Runs `build` once the Model and every animation file settled, with the files
 * that loaded; never when the Model failed. It runs in the reaction of the last
 * one to settle, as a Model alone would: a `Promise.all` would build one
 * microtask later, after a host that awaits Assets Ready took its first step.
 */
export function onceSettled(model: ModelHandle, files: readonly AnimationFile[], build: (loaded: readonly AnimationFile[]) => void): void {
  const loaded = new Set<ClipsHandle>()
  let waiting = files.length + 1
  for (const each of [model, ...files]) {
    reportRejection(
      each.settled.then((outcome) => {
        if (outcome === 'loaded') loaded.add(each)
        waiting -= 1
        if (waiting === 0 && loaded.has(model)) build(files.filter((file) => loaded.has(file)))
      }),
      'animator model settle',
    )
  }
}

/** The names of every node under `root`: what a clip's tracks can move. */
function nodeNames(root: THREE.Object3D): ReadonlySet<string> {
  const names = new Set<string>()
  root.traverse((node) => {
    names.add(node.name)
  })
  return names
}

/** `clip` with only the tracks of nodes the model has, as long as it was: three warns about each track that binds to nothing. */
function onNodes(clip: THREE.AnimationClip, nodes: ReadonlySet<string>): THREE.AnimationClip {
  const tracks = clip.tracks.filter((track) => nodes.has(THREE.PropertyBinding.parseTrackName(track.name).nodeName))
  return tracks.length === clip.tracks.length ? clip : new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode)
}

/**
 * A file's clips under the names they play. A renamed one is a copy that shares
 * its tracks: the cache hands the loaded clip to every character (issue #558).
 * `ignored` runs for an `as` on several clips, which keep their names.
 */
function underNames(clips: readonly THREE.AnimationClip[], as: string | undefined, ignored: () => void): THREE.AnimationClip[] {
  if (as !== undefined && clips.length > 1) ignored()
  const names = animationClipNames(clips.map((clip) => clip.name), as)
  return clips.map((clip, index) => {
    const name = names[index] ?? clip.name
    return name === clip.name ? clip : new THREE.AnimationClip(name, clip.duration, clip.tracks, clip.blendMode)
  })
}

/** What `joinClips` reports of a file, by its url. */
interface JoinReport {
  /** No clip of it moves a node of the Model, so it adds none. */
  readonly mismatch: (url: string) => void
  /** Its entry has an `as` and it has several clips, which keep their names. */
  readonly nameIgnored: (url: string) => void
}

interface JoinedClips {
  readonly animations: readonly THREE.AnimationClip[]
  /** The Model's mapped hips binding, by winning converted clip name. */
  readonly mappedHips: ReadonlyMap<string, string>
}

/**
 * Every clip an Animator can play: the Model's own, then each loaded file's,
 * in list order, whose name is still free, a file's only clip under the `as` of
 * its entry. A clip plays on the nodes the model has. A file whose clips move
 * none of them (or that has no clip) was not made for this skeleton: it adds
 * nothing, and `report.mismatch` runs with its url.
 */
export function joinClips(model: ModelHandle, files: readonly AnimationFile[], report: JoinReport): JoinedClips {
  const mappedHips = new Map<string, string>()
  if (files.length === 0) return { animations: model.animations, mappedHips }
  const nodes = nodeNames(model.root)
  const joined = [...model.animations]
  const taken = new Set(joined.map((clip) => clip.name))
  for (const { url, animations, boneMap, as } of files) {
    const clips = animations.map((clip) => onNodes(clip, nodes))
    if (!clips.some((clip) => clip.tracks.length > 0)) {
      report.mismatch(url)
      continue
    }
    const hips = typeof boneMap?.hips === 'string' ? gltfNodeName(boneMap.hips) : ''
    for (const clip of underNames(clips, as, () => report.nameIgnored(url))) {
      if (taken.has(clip.name)) continue
      taken.add(clip.name)
      joined.push(clip)
      if (hips) mappedHips.set(clip.name, hips)
    }
  }
  return { animations: joined, mappedHips }
}
