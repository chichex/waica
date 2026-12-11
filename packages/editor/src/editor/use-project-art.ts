import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectFS, TreeNode } from '../fs/project-fs'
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

export interface ProjectArt {
  art: ArtItem[]
  /** How many scans have been committed: bumps each time `art` is replaced. */
  loads: number
  /** Re-scans src/art and public (after an import or delete). */
  refresh(): void
  /** Writes image files to src/art (preserving each one's relativePath) and re-scans. */
  importArt(files: DroppedFile[]): Promise<void>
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
 * Whether a texture picker may offer this item. Not `public/`: the built game
 * resolves `src/art` only, and validate_project reports a "public/..." texture.
 */
export function isPickableImage(item: ArtItem): boolean {
  return item.kind === 'image' && !item.path.startsWith('public/')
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
async function scanProjectArt(fs: ProjectFS): Promise<{ items: ArtItem[]; created: string[] }> {
  const created: string[] = []
  const tree = await fs.tree()
  const roots = [findDir(findDir(tree, 'src')?.children, 'art'), findDir(tree, 'public')]
  const files: Array<{ node: TreeNode; kind: ArtItem['kind'] }> = []
  const walk = (nodes?: TreeNode[]): void => {
    for (const node of nodes ?? []) {
      if (node.kind === 'dir') walk(node.children)
      else if (IMAGE_RE.test(node.name)) files.push({ node, kind: 'image' })
      else if (AUDIO_RE.test(node.name)) files.push({ node, kind: 'sound' })
      else if (MODEL_RE.test(node.name)) files.push({ node, kind: 'model' })
    }
  }
  for (const root of roots) walk(root?.children)
  const items: ArtItem[] = []
  for (const { node: file, kind } of files) {
    const bytes = await fs.readFile(file.path)
    if (!bytes) continue
    const type = mimeOf(kind, file.name)
    const url = URL.createObjectURL(new Blob([bytes], { type }))
    created.push(url)
    items.push({ label: file.name, url, uri: file.path, path: file.path, kind })
  }
  return { items, created }
}

/**
 * The project's image library, shared by the Explorer panel, the viewport
 * registry (texture resolution) and the animation editor.
 */
export function useProjectArt(
  fs: ProjectFS,
  resolveArchetypeAsset: (uri: string) => string = (uri) => uri,
): ProjectArt {
  const [library, setLibrary] = useState<{ art: ArtItem[]; loads: number }>({ art: [], loads: 0 })
  const art = library.art
  const [artEpoch, setArtEpoch] = useState(0)
  // Object URLs backing the current `art`: revoked only AFTER a fresh batch
  // is committed, so images never break mid-scan.
  const owned = useRef<string[]>([])

  useEffect(() => {
    let cancelled = false
    reportRejection(scanProjectArt(fs).then(({ items, created }) => {
      if (cancelled) {
        for (const url of created) URL.revokeObjectURL(url)
        return
      }
      for (const url of owned.current) URL.revokeObjectURL(url)
      owned.current = created
      setLibrary((previous) => ({ art: items, loads: previous.loads + 1 }))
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

  const urlFor = useCallback(
    (uri: string): string => art.find((a) => a.uri === uri)?.url ?? resolveArchetypeAsset(uri),
    [art, resolveArchetypeAsset],
  )

  return { art, loads: library.loads, refresh, importArt, urlFor, importProgress }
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
    async (files: DroppedFile[]): Promise<void> => {
      const importable = files.filter(
        (f) => IMAGE_RE.test(f.file.name) || AUDIO_RE.test(f.file.name) || MODEL_RE.test(f.file.name),
      )
      if (!importable.length) return
      setImportProgress({ done: 0, total: importable.length })
      let done = 0
      for (const { file, relativePath } of importable) {
        await fs.writeFile(`src/art/${relativePath}`, new Uint8Array(await file.arrayBuffer()))
        done += 1
        setImportProgress({ done, total: importable.length })
      }
      rescan()
      setImportProgress(null)
    },
    [fs, rescan],
  )
  return { importArt, importProgress }
}
