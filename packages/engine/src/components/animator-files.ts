// The clips an Animator plays from other glb files (issue #441): animation
// files made for the same skeleton, which is to say with bones of the same
// names. They join the Model's own clips in one list; everything after that
// (fades, blends, root motion) reads the list and never asks whose a clip is.
import * as THREE from 'three/webgpu'
import type { ClipsHandle, ModelHandle } from '../assets/model-cache.js'
import { reportRejection } from '../report-rejection.js'

/** One animation file of an Animator: its url, and the clips the cache hands out for it. */
export interface AnimationFile extends ClipsHandle {
  readonly url: string
}

/**
 * The urls an authored `animationFiles` lists, in order. JSON props arrive
 * unchecked: a value that is not a list holds none, an entry that is empty or
 * not text is left out, and either way `onInvalid` runs.
 */
export function animationFileUrls(files: unknown, onInvalid: () => void): string[] {
  const entries: unknown[] = Array.isArray(files) ? files : []
  const urls = entries.filter((file): file is string => typeof file === 'string' && file !== '')
  if (!Array.isArray(files) || urls.length < entries.length) onInvalid()
  return urls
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
 * Every clip an Animator can play: the Model's own, then each loaded file's,
 * in list order, whose name is still free. A clip plays on the nodes the model
 * has. A file whose clips move none of them (or that has no clip) was not made
 * for this skeleton: it adds nothing, and `onMismatch` runs with its url.
 */
export function joinClips(model: ModelHandle, files: readonly AnimationFile[], onMismatch: (url: string) => void): readonly THREE.AnimationClip[] {
  if (files.length === 0) return model.animations
  const nodes = nodeNames(model.root)
  const joined = [...model.animations]
  const taken = new Set(joined.map((clip) => clip.name))
  for (const { url, animations } of files) {
    const clips = animations.map((clip) => onNodes(clip, nodes))
    if (!clips.some((clip) => clip.tracks.length > 0)) {
      onMismatch(url)
      continue
    }
    for (const clip of clips) {
      if (taken.has(clip.name)) continue
      taken.add(clip.name)
      joined.push(clip)
    }
  }
  return joined
}
