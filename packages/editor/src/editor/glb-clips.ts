// The clip names of the glb files a project's Models draw and its Animators
// play from (issue #441), read in the editor (issue #173 CA-4): once per
// project path through ProjectFS, kept for the session, and read again after
// the editor writes that path. What the Animator rows, the state list and the
// state modal offer and check. The same cache provides joints for the root-motion
// picker and detects skins for the brush that paints Model copies (issue #489).
import { animationClipNames, gltfClipNames, gltfSceneJointNames, parseGlbDocument, parseGltfDocument, type ArchetypeArt, type SceneComponentJson } from '@waica/engine'
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import type { ProjectFS } from '../fs/project-fs'
import { reportRejection } from '../report-rejection'
import { clipFilesOf, knownClips, modelSrcOf } from './inspector/component-meta'

/**
 * The project file a Model's `src` or an animation file names
 * (`src/art/hero.glb`), or null for anything the editor does not read from the
 * project: no src, a uri with a scheme (`https:`, `blob:`, `data:`, an
 * archetype's own `waica:` model) or an absolute url path.
 */
export function projectModelPath(src: unknown): string | null {
  if (typeof src !== 'string' || src === '') return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('/')) return null
  return src
}

/** A file's GLB clip names, skin flag and named joints in its loaded glTF scene. */
interface ModelFacts {
  readonly names: readonly string[] | null
  readonly skinned: boolean
  readonly bones: readonly string[] | null
}

const NO_FACTS: ModelFacts = { names: null, skinned: false, bones: null }

function readModelFacts(bytes: Uint8Array | null): ModelFacts {
  if (!bytes) return NO_FACTS
  const glb = parseGlbDocument(bytes)
  const document = glb ?? parseGltfDocument(new TextDecoder().decode(bytes))
  if (!document) return NO_FACTS
  return {
    names: glb && gltfClipNames(glb),
    skinned: Array.isArray(document.skins) && document.skins.length > 0,
    bones: gltfSceneJointNames(document),
  }
}

/** Reads only a URL already resolved from a declared waica: catalogue model. */
async function catalogueBytes(url: string): Promise<Uint8Array | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
}

/** A path's read: in flight, or done with what the file says. */
type ClipRead = { readonly state: 'reading' } | { readonly state: 'read'; readonly facts: ModelFacts }

/** The glb clip names of project files by path, and which have a skeleton, each read once until the path is written again (issue #173 inference 4). */
export class GlbClipCache {
  private readonly reads = new Map<string, ClipRead>()
  /** What a path's last settled read gave, shown while it is read again so the UI does not flicker. */
  private readonly previous = new Map<string, ModelFacts>()
  private readonly listeners = new Set<() => void>()
  private changes = 0

  constructor(private readonly fs: Pick<ProjectFS, 'readFile'>) {}

  /** How many times a read settled or a path was invalidated: what a hook watches to look at its paths again. */
  get revision(): number {
    return this.changes
  }

  /** For useSyncExternalStore: `listener` runs whenever a read settles or a path is invalidated. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The clip names read for `path` (the previous read's while it is read again); null while unread, or unreadable. */
  peek(path: string): readonly string[] | null {
    return this.facts(path).names
  }

  /** Whether the file read for `path` declares a skeleton; false while unread, or unreadable. */
  skinned(path: string): boolean {
    return this.facts(path).skinned
  }

  /** The original joint names of the loaded scene; null while unread or unreadable. */
  bones(path: string): readonly string[] | null {
    return this.facts(path).bones
  }

  /** Starts reading `path` unless it is read or being read. */
  load(path: string): void {
    this.loadFrom(path, () => this.fs.readFile(path))
  }

  /** The resolved URL is also the cache identity: a new catalogue can resolve the same URI differently. */
  loadCatalogue(url: string): void {
    this.loadFrom(`waica:${url}`, () => catalogueBytes(url), null)
  }

  private loadFrom(path: string, read: () => Promise<Uint8Array | null>, onFailure: ModelFacts | null = NO_FACTS): void {
    if (this.reads.has(path)) return
    const reading: ClipRead = { state: 'reading' }
    this.reads.set(path, reading)
    const settle = (facts: ModelFacts | null): void => {
      // A write while reading dropped this read: its bytes may be stale.
      if (this.reads.get(path) !== reading) return
      if (facts) this.reads.set(path, { state: 'read', facts })
      else this.reads.delete(path) // A failed catalogue fetch can retry on the next selection.
      this.previous.delete(path)
      this.notify()
    }
    reportRejection(
      read().then(
        (bytes) => settle(bytes ? readModelFacts(bytes) : onFailure),
        () => settle(onFailure),
      ),
      `read model metadata for ${path}`,
    )
  }

  /** Forgets `path`'s read, so the next `load` reads the file again. */
  invalidate(path: string): void {
    const read = this.reads.get(path)
    if (!read) return
    if (read.state === 'read') this.previous.set(path, read.facts)
    this.reads.delete(path)
    this.notify()
  }

  private facts(path: string): ModelFacts {
    const read = this.reads.get(path)
    return read?.state === 'read' ? read.facts : (this.previous.get(path) ?? NO_FACTS)
  }

  private notify(): void {
    this.changes += 1
    for (const listener of this.listeners) listener()
  }
}

/**
 * `fs` with every write and delete reported to `onWrite` once it is done:
 * the Editor works through it, so a glb the editor writes is read again.
 */
export function observeWrites(fs: ProjectFS, onWrite: (path: string) => void): ProjectFS {
  const reported =
    <A extends unknown[]>(write: (path: string, ...rest: A) => Promise<void>) =>
    async (path: string, ...rest: A): Promise<void> => {
      await write(path, ...rest)
      onWrite(path)
    }
  // A Served Folder reads an installed archetype package through its own route (ADR 0051).
  const readPackageFile = fs.readPackageFile?.bind(fs)
  return {
    ...(readPackageFile ? { readPackageFile } : {}),
    name: fs.name,
    kind: fs.kind,
    diskPath: fs.diskPath,
    readText: (path) => fs.readText(path),
    readFile: (path) => fs.readFile(path),
    tree: () => fs.tree(),
    writeText: reported((path, content: string) => fs.writeText(path, content)),
    writeFile: reported((path, bytes: Uint8Array<ArrayBuffer>) => fs.writeFile(path, bytes)),
    deleteFile: reported((path) => fs.deleteFile(path)),
  }
}

/** One project's clip cache, and that project's files with every write reported to it. */
interface GlbClipSession {
  readonly source: ProjectFS
  readonly fs: ProjectFS
  readonly cache: GlbClipCache
}

function glbClipSession(source: ProjectFS): GlbClipSession {
  const cache = new GlbClipCache(source)
  return { source, cache, fs: observeWrites(source, (path) => cache.invalidate(path)) }
}

/**
 * The Editor's clip cache over `fs`, and the `fs` the Editor works through
 * so its own writes refresh the cache; a new one when another project opens.
 */
export function useGlbClipSession(fs: ProjectFS): GlbClipSession {
  const [session, setSession] = useState(() => glbClipSession(fs))
  if (session.source === fs) return session
  const next = glbClipSession(fs)
  setSession(next)
  return next
}

/** The Editor's clip cache; null outside an Editor, where every glb's clips are unknown. */
export const GlbClipsContext = createContext<GlbClipCache | null>(null)

const NO_SUBSCRIPTION = (): (() => void) => () => {}

/** Asks `cache` to read `paths` (null for a file that is not the project's), and renders again whenever it changes. */
function useGlbReads(cache: GlbClipCache | null, paths: readonly (string | null)[]): void {
  // A render to a string (no effects ever run) has read nothing.
  useSyncExternalStore(cache?.subscribe ?? NO_SUBSCRIPTION, () => cache?.revision ?? 0, () => 0)
  // After every render, so also after a write invalidated a path; load() skips a read in flight or done.
  useEffect(() => {
    for (const path of paths) if (cache && path) cache.load(path)
  })
}

/** The clips an Animator can play from its files, as far as the editor read them. */
export interface AnimatorGlbClips {
  /** Its Model's clips, then its animation files', each name once; null while one of the files is unknown. */
  readonly known: readonly string[] | null
  /** The clips of the files that were read, in the same order, whether or not every one was. */
  readonly read: readonly string[]
}

/**
 * The clip names of the glbs an entity's Animator plays from (issue #441),
 * read through the Editor's cache, under the names their entries give (issue
 * #558). A file is unknown when it is no project file, is still being read, is
 * missing or holds bytes that are not a glb.
 */
export function useAnimatorGlbClips(components: readonly SceneComponentJson[]): AnimatorGlbClips {
  const cache = useContext(GlbClipsContext)
  const entries = clipFilesOf(components).map(({ file, as }) => ({ path: projectModelPath(file), as }))
  useGlbReads(cache, entries.map(({ path }) => path))
  const files = entries.map(({ path, as }) => {
    const names = cache && path ? cache.peek(path) : null
    return names && animationClipNames(names, as)
  })
  const read = [...new Set(files.flatMap((names) => names ?? []))]
  return { known: files.includes(null) ? null : read, read }
}

/** Whether the file that the entity's Model draws, read through `cache`, has a skeleton: false while it is being read, and for one that is not the project's. */
export function useModelSkinned(components: readonly SceneComponentJson[], cache: GlbClipCache | null): boolean {
  const path = projectModelPath(modelSrcOf(components))
  useGlbReads(cache, [path])
  return cache !== null && path !== null && cache.skinned(path)
}

/** The bones the inspector can offer: only from the sibling Model, never from animationFiles. */
export function useModelBones(components: readonly SceneComponentJson[], art: readonly ArchetypeArt[], resolveAsset: (uri: string) => string): readonly string[] | null {
  const cache = useContext(GlbClipsContext)
  const src = modelSrcOf(components)
  const path = projectModelPath(src)
  const declared = typeof src === 'string' && src.startsWith('waica:') && art.some((entry) => entry.uri === src && entry.kind === 'model')
  const url = declared ? resolveAsset(src) : null
  useGlbReads(cache, [path])
  useEffect(() => {
    if (url && url !== src) cache?.loadCatalogue(url)
  }, [cache, src, url])
  const key = url ? `waica:${url}` : path
  return key && cache ? cache.bones(key) : null
}

/**
 * The clip names an entity's or prefab's states can be checked against
 * (issue #173 CA-7): its Model's and its animation files' glb clips when it
 * names a file (null while unknown), else its sprite's.
 */
export function useKnownClips(appearance: SceneComponentJson | null, components: readonly SceneComponentJson[]): readonly string[] | null {
  return knownClips(appearance, components, useAnimatorGlbClips(components).known)
}
