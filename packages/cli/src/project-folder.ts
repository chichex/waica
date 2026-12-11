import { randomBytes } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { chmod, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * One entry of the Served Folder's tree, in the shape the editor's
 * `ProjectFS.tree()` returns: project paths use `/`, whatever the platform.
 */
export interface FolderEntry {
  name: string
  path: string
  kind: 'file' | 'dir'
  children?: FolderEntry[]
}

/**
 * Directories the server never lists, reads or writes, at any depth: the
 * editor never asks for them, `node_modules` is too big to walk on every
 * tree, and a file written under `.git/hooks` or `node_modules` would run as
 * code on the next commit or install.
 */
export const REFUSED_SEGMENTS: ReadonlySet<string> = new Set(['.git', 'node_modules'])

/**
 * Directories the tree leaves out, unwalked, as the editor's own tree does
 * (`EXCLUDED_DIRS` in packages/editor/src/fs/project-fs.ts, which
 * project-folder.test.ts pins to these with `REFUSED_SEGMENTS`): build output
 * the editor never shows. A request may still name a file in them.
 */
export const UNLISTED_DIRS: ReadonlySet<string> = new Set(['dist', '.vite', '.DS_Store'])

/** Left out at the root only: `waica export desktop`'s default output, a whole Electron app. */
export const UNLISTED_ROOT_DIRS: ReadonlySet<string> = new Set(['export'])

/** The suffix of the file a write goes through before it is renamed into place. */
const TEMPORARY_SUFFIX = '.waica-tmp'

/** Code points HFS+ ignores in a name, so `.g\u200cit` is `.git` there (git refuses them for the same reason). */
const HFS_IGNORED = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/gu

/** The 8.3 short names NTFS may give `.git` and `node_modules` (`GIT~1`, `NODE_M~1`). */
const NTFS_SHORT_NAME = /^(git|node_m)~\d+$/

/** A project path the server refuses (malformed, or outside the folder): the API answers with `status`. */
export class ProjectPathError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403,
  ) {
    super(message)
    this.name = 'ProjectPathError'
  }
}

/**
 * True for a refused directory under the other spellings a file system takes
 * for it: in any case (macOS and Windows ignore it: `.GIT`), with the code
 * points HFS+ ignores, or by its NTFS short name. Trailing dots and spaces,
 * which Windows drops (`.git.`), never reach here: `projectPathSegments`
 * refuses them first.
 */
function isRefusedSegment(segment: string): boolean {
  const folded = segment.replace(HFS_IGNORED, '').toLowerCase()
  return REFUSED_SEGMENTS.has(folded) || NTFS_SHORT_NAME.test(folded)
}

/** True when `projectPathSegments` accepts `projectPath`: the API can name it. */
function isAddressable(projectPath: string): boolean {
  try {
    projectPathSegments(projectPath)
    return true
  } catch {
    return false
  }
}

/** True for an entry the tree leaves out: refused, a symbolic link, a write in progress, build output, or a name no request can carry. */
function isUnlisted(entry: Dirent, base: string, projectPath: string): boolean {
  if (isRefusedSegment(entry.name) || entry.isSymbolicLink() || entry.name.endsWith(TEMPORARY_SUFFIX)) return true
  if (entry.isDirectory() && (UNLISTED_DIRS.has(entry.name) || (base === '' && UNLISTED_ROOT_DIRS.has(entry.name)))) return true
  return !isAddressable(projectPath)
}


/**
 * The segments of a project path, or a `ProjectPathError` (400): relative,
 * `/`-separated, no empty, `.` or `..` segment, none ending in a dot or a
 * space (which Windows drops, so `.git.` is `.git` and `.. ` is `..`), no
 * backslash, colon or NUL (Windows separators, drive letters and streams),
 * and never into `.git` or `node_modules`.
 */
export function projectPathSegments(projectPath: string): string[] {
  if (projectPath.length === 0 || projectPath.length > 1024) {
    throw new ProjectPathError('a project path must be 1 to 1024 characters long', 400)
  }
  if (/[\\:\0]/.test(projectPath)) {
    throw new ProjectPathError(`"${projectPath}" holds a backslash, a colon or a NUL`, 400)
  }
  const segments = projectPath.split('/')
  for (const segment of segments) {
    if (segment === '' || /[. ]$/.test(segment)) {
      throw new ProjectPathError(`"${projectPath}" is not a relative path inside the project`, 400)
    }
    if (isRefusedSegment(segment)) {
      throw new ProjectPathError(`"${projectPath}" is inside ${segment}, which the editor never touches`, 400)
    }
  }
  return segments
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** A directory the tree cannot read (no permission) or that went away while it was walked: it is left out. */
function isUnreadable(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return isMissing(error) || code === 'EACCES' || code === 'EPERM'
}

/**
 * The folder `waica <dir>` serves to the editor (ADR 0048): every read,
 * write, delete and listing stays inside it. A path is checked as text
 * first, then against the real, symlink-resolved location of what it names,
 * so a symbolic link inside the folder never reaches a file outside it.
 */
export class ProjectFolder {
  private constructor(
    /** The folder's real path, symbolic links resolved. */
    readonly root: string,
  ) {}

  /** The folder at `dir`; throws when there is none. */
  static async open(dir: string): Promise<ProjectFolder> {
    const resolved = path.resolve(dir)
    const info = await stat(resolved).catch((error: unknown) => {
      if (isMissing(error)) throw new Error(`there is no folder at ${resolved} — create it first`, { cause: error })
      throw error
    })
    if (!info.isDirectory()) throw new Error(`${resolved} is a file, not a folder`)
    return new ProjectFolder(await realpath(resolved))
  }

  /** The folder's own name, which the editor shows as the project's. */
  get name(): string {
    return path.basename(this.root)
  }

  private inside(real: string): boolean {
    return real === this.root || real.startsWith(this.root + path.sep)
  }

  /** `real` must be inside the folder, or the request is refused (403). */
  private confine(real: string, projectPath: string): void {
    if (!this.inside(real)) {
      throw new ProjectPathError(`"${projectPath}" leads outside the project folder`, 403)
    }
  }

  /** The real path of the nearest existing ancestor of `target` (the folder itself at worst). */
  private async nearestExisting(target: string): Promise<string> {
    for (let current = target; ; current = path.dirname(current)) {
      try {
        return await realpath(current)
      } catch (error) {
        if (!isMissing(error) || current === this.root) throw error
      }
    }
  }

  /** The absolute path `projectPath` names, before any symbolic link is resolved. */
  private target(projectPath: string): string {
    return path.join(this.root, ...projectPathSegments(projectPath))
  }

  /** A file's bytes, or null when there is no file at `projectPath`. */
  async read(projectPath: string): Promise<Buffer | null> {
    const target = this.target(projectPath)
    let real: string
    try {
      real = await realpath(target)
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
    this.confine(real, projectPath)
    if (!(await stat(real)).isFile()) return null
    return readFile(real)
  }

  /**
   * Writes `bytes` to `projectPath`, creating its directories: into a
   * temporary file beside it, then renamed over it, so a reader never sees
   * half a file. The file it replaces keeps its mode, so `git diff` shows
   * the content change only. A symbolic link at `projectPath` is written
   * through only when it leads inside the folder.
   */
  async write(projectPath: string, bytes: Uint8Array): Promise<void> {
    const target = this.target(projectPath)
    this.confine(await this.nearestExisting(target), projectPath)
    const existing = await realpath(target).catch((error: unknown) => {
      if (isMissing(error)) return null
      throw error
    })
    if (existing !== null) {
      this.confine(existing, projectPath)
      if ((await stat(existing)).isDirectory()) {
        throw new ProjectPathError(`"${projectPath}" is a folder`, 400)
      }
    }
    const destination = existing ?? target
    await mkdir(path.dirname(destination), { recursive: true })
    // The created directories sit under the checked ancestor; check again in case one of them raced into a link.
    this.confine(await realpath(path.dirname(destination)), projectPath)
    await this.replace(destination, bytes, existing === null ? null : (await stat(existing)).mode)
  }

  /**
   * Writes `bytes` into a temporary file beside `destination`, gives it
   * `mode` (the replaced file's), then renames it into place. The temporary
   * name has a fixed length, so any name the disk allows can be written.
   */
  private async replace(destination: string, bytes: Uint8Array, mode: number | null): Promise<void> {
    const temporary = path.join(path.dirname(destination), `.${randomBytes(8).toString('hex')}${TEMPORARY_SUFFIX}`)
    try {
      await writeFile(temporary, bytes)
      if (mode !== null) await chmod(temporary, mode & 0o7777)
      await rename(temporary, destination)
    } catch (error) {
      // The failure that matters is the write's: a failed cleanup must not replace it.
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
  }

  /** Deletes the file at `projectPath` (a symbolic link itself, never what it points at); false when there is none. */
  async remove(projectPath: string): Promise<boolean> {
    const target = this.target(projectPath)
    let parent: string
    try {
      parent = await realpath(path.dirname(target))
    } catch (error) {
      if (isMissing(error)) return false
      throw error
    }
    this.confine(parent, projectPath)
    const entry = path.join(parent, path.basename(target))
    const info = await lstat(entry).catch((error: unknown) => {
      if (isMissing(error)) return null
      throw error
    })
    if (info === null) return false
    if (info.isDirectory()) throw new ProjectPathError(`"${projectPath}" is a folder`, 400)
    await unlink(entry)
    return true
  }

  /**
   * Every file and directory under the folder that the editor shows and the
   * API can name, directories first and each level sorted by name, as the
   * editor's tree sorts them. Symbolic links are left out, so the listing
   * never leaves the folder or loops; so is a directory it cannot read.
   */
  async tree(): Promise<FolderEntry[]> {
    return this.walk(this.root, '')
  }

  private async walk(directory: string, base: string): Promise<FolderEntry[]> {
    const entries: Dirent[] = await readdir(directory, { withFileTypes: true })
    const nodes: FolderEntry[] = []
    for (const entry of entries) {
      const projectPath = base ? `${base}/${entry.name}` : entry.name
      if (isUnlisted(entry, base, projectPath)) continue
      if (entry.isDirectory()) {
        const children = await this.walk(path.join(directory, entry.name), projectPath).catch((error: unknown) => {
          if (isUnreadable(error)) return null
          throw error
        })
        if (children !== null) nodes.push({ name: entry.name, path: projectPath, kind: 'dir', children })
      } else if (entry.isFile()) {
        nodes.push({ name: entry.name, path: projectPath, kind: 'file' })
      }
    }
    return nodes.sort((a, b) =>
      a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1,
    )
  }
}
