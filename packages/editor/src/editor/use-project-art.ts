import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { PROJECT_TEXTURE_FILE_RE, globsArtSubfolders, isBundledArtPath, isSixteenBitPngHeader, unbundledArtHint, withArtSubfolders, type SceneRegistry } from '@waica/engine'
import type { ProjectFS, TreeNode } from '../fs/project-fs'
import { isJsonObject, readJsonObject } from '../json-object'
import { GAME_PATH } from '../project/game'
import { reportRejection } from '../report-rejection'

export interface ArtItem {
  label: string
  /** Displayable URL: an object URL over the project file's bytes. */
  url: string
  /** What texture/sound props store: the project path, e.g. 'src/art/foo.png'. */
  uri: string
  /** Project file path. */
  path: string
  /**
   * Image pickers (Appearance, Tilemap, Animation) show only 'image'; a ref: 'sound' prop shows only
   * 'sound'; a kind: 'model' prop (Model.src) shows only 'model' (.glb and .gltf).
   */
  kind: 'image' | 'sound' | 'model'
  /** Under src/art/ but out of reach of the Project's glob (ADR 0049): listed, never offered. */
  unbuilt?: boolean
  /** PNG header reports 16 bits per channel, which WebGPU cannot copy as a regular texture. */
  sixteenBit?: boolean
}

/** A folder of art, grouped by the path the source files were dropped under. */
export interface ArtFolder {
  /** Empty for the implicit root folder. */
  name: string
  /** Full folder key ('Sprites/Player'), stable across re-scans — used as UI state id. */
  path: string
  folders: ArtFolder[]
  items: ArtItem[]
}

/** A file about to be imported, carrying the folder path it was dropped under (if any). */
export interface DroppedFile {
  file: File
  /** Path relative to the drop root, folders preserved with '/'. Equals file.name for loose files. */
  relativePath: string
}

/**
 * Writes art files into the Project; resolves to the uris it wrote that the
 * build will not resolve. The editor's always answers with a set; `void` lets
 * another importer report none.
 */
export type ImportArt = (files: DroppedFile[]) => Promise<ReadonlySet<string> | void>

/** The project's bone maps by name (issue #449). */
export type ProjectBoneMaps = NonNullable<SceneRegistry['boneMaps']>

export interface ProjectArt {
  art: ArtItem[]
  /** Texture paths including formats not offered by pickers; a nonempty hint means outside the build glob. */
  textureFiles: ReadonlyMap<string, string>
  /** The bone maps of src/game.json, for the animation files among the art: the stage's registry and the Inspector read these. */
  boneMaps: ProjectBoneMaps
  /** Reads them from disk again, never rejecting: a person or an agent writes them while the editor is open. */
  refreshBoneMaps: () => Promise<void>
  /** How many scans have been committed: bumps each time `art` is replaced. */
  loads: number
  /** Re-scans src/art and public (after an import or delete). */
  refresh(): void
  /** Writes art files to src/art (preserving each one's relativePath) and re-scans; see ImportArt. */
  importArt: ImportArt
  /** Displayable URL for a stored texture uri (art match, then archetype assets). */
  urlFor(uri: string): string
  /** Live progress while importArt is writing files; null when idle. */
  importProgress: { done: number; total: number } | null
}

export const IMAGE_RE = /\.(png|jpe?g)$/i
/** The one shipped audio format (inference 3 of the audio subsystem spec). */
export const AUDIO_RE = /\.ogg$/i
/** glTF in its binary and JSON forms (issue #154). A .gltf's sidecar files are the user's to import alongside. */
export const MODEL_RE = /\.(glb|gltf)$/i

async function readDirectoryEntries(
  reader: FileSystemDirectoryReader,
): Promise<FileSystemEntry[]> {
  const entries: FileSystemEntry[] = []
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    )
    if (batch.length === 0) break
    entries.push(...batch)
  }
  return entries
}

async function collectEntry(entry: FileSystemEntry, basePath: string): Promise<DroppedFile[]> {
  const relativePath = basePath ? `${basePath}/${entry.name}` : entry.name
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    )
    return [{ file, relativePath }]
  }
  if (entry.isDirectory) {
    const children = await readDirectoryEntries(
      (entry as FileSystemDirectoryEntry).createReader(),
    )
    const nested = await Promise.all(children.map((child) => collectEntry(child, relativePath)))
    return nested.flat()
  }
  return []
}

/**
 * Reads a drop's files, recursing into dropped folders via the
 * webkitGetAsEntry entry API (supported by every current browser despite the
 * prefix) and preserving each file's path within the drop. Falls back to the
 * flat file list when entries aren't available, e.g. in tests that only stub
 * `dataTransfer.files`.
 */
export async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<DroppedFile[]> {
  const items = [...dataTransfer.items].filter((item) => item.kind === 'file')
  const entries = items.map((item) =>
    typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null,
  )
  if (entries.length === 0 || entries.some((entry) => entry == null)) {
    return [...dataTransfer.files].map((file) => ({ file, relativePath: file.name }))
  }
  const lists = await Promise.all(
    entries.map((entry) => collectEntry(entry as FileSystemEntry, '')),
  )
  return lists.flat()
}

/**
 * Whether the built game resolves this item, and so a picker may offer it. Not
 * `public/`, and not a subfolder the Project's glob skips: validate_project
 * reports both.
 */
export function isShippedArt(item: ArtItem): boolean {
  return !item.unbuilt && !item.path.startsWith('public/')
}

/** Whether a texture picker may offer this item. */
export function isPickableImage(item: ArtItem): boolean {
  return item.kind === 'image' && isShippedArt(item)
}

/** A project file by its path under src/art/, which tells apart same-named files; any other item by its label. */
export function pickerLabel(item: ArtItem): string {
  return item.path.startsWith('src/art/') ? artDisplayPath(item) : item.label
}

/**
 * Imports dropped files; the uri to give a prop for `chosen`. Null when the
 * build would not resolve it, and says so where the user dropped it.
 */
export async function importForPick(files: DroppedFile[], chosen: DroppedFile, importArt: ImportArt): Promise<string | null> {
  const unbuilt = await importArt(files)
  // importArt writes to src/art/<relativePath>, so the stored uri is deterministic.
  const uri = `src/art/${chosen.relativePath}`
  if (!unbuilt?.has(uri)) return uri
  window.alert(`Imported ${uri}, but not selected: src/main.ts does not bundle it. See the Art panel.`)
  return null
}

/** Whether the Project's own src/main.ts bundles subfolders of src/art/. */
async function bundlesSubfolders(fs: ProjectFS): Promise<boolean> {
  return globsArtSubfolders(await readMain(fs))
}

async function readMain(fs: ProjectFS): Promise<string> {
  const main = await fs.readFile('src/main.ts')
  return main ? new TextDecoder().decode(main) : ''
}

function findDir(nodes: TreeNode[] | undefined, name: string): TreeNode | undefined {
  return nodes?.find((n) => n.kind === 'dir' && n.name === name)
}

/** Path shown in the folder tree: art's own two scan roots collapsed away. */
export function artDisplayPath(item: ArtItem): string {
  if (item.path.startsWith('src/art/')) return item.path.slice('src/art/'.length)
  if (item.path.startsWith('public/')) return item.path.slice('public/'.length)
  return item.path
}

/** Groups flat art items into the folder tree their paths imply, sorted folders-then-files. */
export function buildArtTree(art: ArtItem[]): ArtFolder {
  const root: ArtFolder = { name: '', path: '', folders: [], items: [] }
  for (const item of art) {
    const segments = artDisplayPath(item).split('/')
    segments.pop() // the filename itself — item.label already carries it
    let node = root
    let path = ''
    for (const segment of segments) {
      path = path ? `${path}/${segment}` : segment
      let child = node.folders.find((f) => f.name === segment)
      if (!child) {
        child = { name: segment, path, folders: [], items: [] }
        node.folders.push(child)
      }
      node = child
    }
    node.items.push(item)
  }
  const sortNode = (node: ArtFolder): void => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name))
    node.items.sort((a, b) => a.label.localeCompare(b.label))
    node.folders.forEach(sortNode)
  }
  sortNode(root)
  return root
}

/** The MIME type an art file's object URL is served with. */
function mimeOf(kind: ArtItem['kind'], name: string): string {
  if (kind === 'sound') return 'audio/ogg'
  if (kind === 'model') return /\.glb$/i.test(name) ? 'model/gltf-binary' : 'model/gltf+json'
  return /\.png$/i.test(name) ? 'image/png' : 'image/jpeg'
}

/** Every image, sound and model under src/art and public, each behind a fresh object URL. */
async function scanProjectArt(fs: ProjectFS) {
  const created: string[] = []
  const tree = await fs.tree()
  const roots = [findDir(findDir(tree, 'src')?.children, 'art'), findDir(tree, 'public')]
  const files: Array<{ node: TreeNode; kind: ArtItem['kind'] }> = []
  const texturePaths: string[] = []
  const walk = (nodes?: TreeNode[]): void => {
    for (const node of nodes ?? []) {
      if (node.kind === 'dir') walk(node.children)
      else collectArtFile(node, { files, texturePaths })
    }
  }
  for (const root of roots) walk(root?.children)
  const main = await readMain(fs)
  const subfolders = globsArtSubfolders(main)
  const unbuiltHint = unbundledArtHint(withArtSubfolders(main) !== null)
  const items: ArtItem[] = []
  for (const { node: file, kind } of files) {
    const bytes = await fs.readFile(file.path)
    if (!bytes) continue
    const type = mimeOf(kind, file.name)
    const url = URL.createObjectURL(new Blob([bytes], { type }))
    created.push(url)
    const unbuilt = file.path.startsWith('src/art/') && !isBundledArtPath(file.path, subfolders)
    const sixteenBit = /\.png$/i.test(file.name) && isSixteenBitPngHeader(bytes)
    items.push({ label: file.name, url, uri: file.path, path: file.path, kind, ...(unbuilt && { unbuilt }), ...(sixteenBit && { sixteenBit }) })
  }
  const textureFiles = new Map(texturePaths.map((path) => [path, path.startsWith('src/art/') && !isBundledArtPath(path, subfolders) ? unbuiltHint : '']))
  return { items, created, textureFiles }
}

function collectArtFile(node: TreeNode, { files, texturePaths }: {
  files: Array<{ node: TreeNode; kind: ArtItem['kind'] }>; texturePaths: string[]
}): void {
  if (PROJECT_TEXTURE_FILE_RE.test(node.name)) texturePaths.push(node.path)
  if (IMAGE_RE.test(node.name)) files.push({ node, kind: 'image' })
  else if (AUDIO_RE.test(node.name)) files.push({ node, kind: 'sound' })
  else if (MODEL_RE.test(node.name)) files.push({ node, kind: 'model' })
}

/** The bone maps src/game.json holds; none while the file is missing, unreadable or half written, or holds no object of them. */
async function readBoneMaps(fs: ProjectFS): Promise<ProjectBoneMaps> {
  // A failed read must not take the art scanned beside it down with it.
  const text = await fs.readText(GAME_PATH).catch(() => null)
  const maps = text === null ? null : readJsonObject(text)?.boneMaps
  // What each map holds stays unchecked: the engine reads it as such, and validate_project reports it.
  return isJsonObject(maps) ? (maps as ProjectBoneMaps) : {}
}

interface ArtLibrary {
  art: ArtItem[]
  textureFiles: ProjectArt['textureFiles']
  loads: number
  boneMaps: ProjectBoneMaps
  /** Which read of src/game.json they come from: reads are numbered as they start. */
  boneMapsRead: number
}

/** `library` with the bone maps of the given read, unless a later one's are there; maps that did not change stay the same object, and so does the stage's registry. */
function withBoneMaps(library: ArtLibrary, boneMaps: ProjectBoneMaps, read: number): ArtLibrary {
  if (read < library.boneMapsRead) return library
  const changed = JSON.stringify(boneMaps) !== JSON.stringify(library.boneMaps)
  return { ...library, boneMaps: changed ? boneMaps : library.boneMaps, boneMapsRead: read }
}

/** A stable callback that reads the bone maps again into the library, numbered among the reads `readsRef` counts. */
function useBoneMapRefresh(fs: ProjectFS, readsRef: RefObject<number>, setLibrary: Dispatch<SetStateAction<ArtLibrary>>): () => Promise<void> {
  return useCallback(async () => {
    const read = (readsRef.current += 1)
    const boneMaps = await readBoneMaps(fs)
    setLibrary((previous) => withBoneMaps(previous, boneMaps, read))
  }, [fs, readsRef, setLibrary])
}

/**
 * The project's image library, shared by the Explorer panel, the viewport
 * registry (texture resolution) and the animation editor.
 */
export function useProjectArt(
  fs: ProjectFS,
  resolveArchetypeAsset: (uri: string) => string = (uri) => uri,
): ProjectArt {
  const [library, setLibrary] = useState<ArtLibrary>({ art: [], textureFiles: new Map(), loads: 0, boneMaps: {}, boneMapsRead: 0 })
  const art = library.art
  const [artEpoch, setArtEpoch] = useState(0)
  // Object URLs backing the current `art`: revoked only AFTER a fresh batch
  // is committed, so images never break mid-scan.
  const owned = useRef<string[]>([])
  /** How many reads of the bone maps have started, by a scan or a refresh. */
  const readsRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    const read = (readsRef.current += 1)
    reportRejection(Promise.all([scanProjectArt(fs), readBoneMaps(fs)]).then(([{ items, created, textureFiles }, boneMaps]) => {
      if (cancelled) {
        for (const url of created) URL.revokeObjectURL(url)
        return
      }
      for (const url of owned.current) URL.revokeObjectURL(url)
      owned.current = created
      setLibrary((previous) => ({ ...withBoneMaps(previous, boneMaps, read), art: items, textureFiles, loads: previous.loads + 1 }))
    }), 'load project art')
    return () => {
      cancelled = true
    }
  }, [fs, artEpoch])

  useEffect(
    () => () => {
      for (const url of owned.current) URL.revokeObjectURL(url)
    },
    [],
  )

  const refresh = useCallback((): void => setArtEpoch((e) => e + 1), [])
  const { importArt, importProgress } = useArtImport(fs, refresh)
  const refreshBoneMaps = useBoneMapRefresh(fs, readsRef, setLibrary)

  const urlFor = useCallback(
    (uri: string): string => art.find((a) => a.uri === uri)?.url ?? resolveArchetypeAsset(uri),
    [art, resolveArchetypeAsset],
  )

  return { art, textureFiles: library.textureFiles, loads: library.loads, refresh, importArt, urlFor, importProgress, boneMaps: library.boneMaps, refreshBoneMaps }
}

/** Writes dropped images, sounds and models to src/art, reporting progress, then re-scans. */
function useArtImport(
  fs: ProjectFS,
  rescan: () => void,
): Pick<ProjectArt, 'importArt' | 'importProgress'> {
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(
    null,
  )
  const importArt = useCallback(
    async (files: DroppedFile[]): Promise<ReadonlySet<string>> => {
      const importable = files.filter(
        (f) => IMAGE_RE.test(f.file.name) || AUDIO_RE.test(f.file.name) || MODEL_RE.test(f.file.name),
      )
      if (!importable.length) return new Set()
      setImportProgress({ done: 0, total: importable.length })
      let done = 0
      for (const { file, relativePath } of importable) {
        await fs.writeFile(`src/art/${relativePath}`, new Uint8Array(await file.arrayBuffer()))
        done += 1
        setImportProgress({ done, total: importable.length })
      }
      rescan()
      setImportProgress(null)
      const subfolders = await bundlesSubfolders(fs)
      const written = importable.map(({ relativePath }) => `src/art/${relativePath}`)
      return new Set(written.filter((path) => !isBundledArtPath(path, subfolders)))
    },
    [fs, rescan],
  )
  return { importArt, importProgress }
}
