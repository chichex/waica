import { globsArtSubfolders, isBundledArtPath, withArtSubfolders } from '@waica/engine'
import type { Dirent } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

/** A folder or file that is missing, is the other kind or cannot be read names nothing; the check goes on. */
const UNREADABLE = new Set(['ENOENT', 'ENOTDIR', 'EISDIR', 'EACCES', 'EPERM', 'ELOOP'])

async function orWhenUnreadable<T>(read: Promise<T>, fallback: T): Promise<T> {
  try {
    return await read
  } catch (error) {
    if (UNREADABLE.has((error as NodeJS.ErrnoException).code ?? '')) return fallback
    throw error
  }
}

/** What an entry is once a link is followed; a dangling link is nothing. */
async function followed(entry: Dirent, target: string): Promise<Pick<Dirent, 'isFile' | 'isDirectory'> | undefined> {
  return entry.isSymbolicLink() ? stat(target).catch(() => undefined) : entry
}

/**
 * Every file under `directory`, as "/"-separated paths from it. Symlinks are
 * followed, as Vite follows them; `above` holds the real folders being walked,
 * so a link back to one of them ends there. An entry `skip` names is neither
 * listed nor walked into.
 */
export async function filesUnder(
  directory: string,
  skip: (name: string) => boolean = () => false,
  above: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const files: string[] = []
  for (const entry of await orWhenUnreadable(readdir(directory, { withFileTypes: true }), [])) {
    if (skip(entry.name)) continue
    const target = path.join(directory, entry.name)
    const kind = await followed(entry, target)
    if (kind?.isFile()) files.push(entry.name)
    if (!kind?.isDirectory()) continue
    const here = new Set([...above, await realpath(directory)])
    if (here.has(await realpath(target))) continue
    const nested = await filesUnder(target, skip, here)
    files.push(...nested.map((file) => `${entry.name}/${file}`))
  }
  return files
}

export interface ProjectArtFiles {
  /** The files the build bundles, as paths from src/art/. */
  bundled: readonly string[]
  /** The "src/art/…" paths left out only because src/main.ts does not glob subfolders. */
  unbundled: ReadonlySet<string>
  /** Whether src/main.ts holds the template's one-level glob, which a message can then name. */
  templateGlob: boolean
}

/** The files of src/art/, split by what the Project's own src/main.ts globs (ADR 0049). */
export async function projectArtFiles(projectPath: string): Promise<ProjectArtFiles> {
  const main = await orWhenUnreadable(readFile(path.join(projectPath, 'src/main.ts'), 'utf8'), '')
  const subfolders = globsArtSubfolders(main)
  // What no glob reaches is not walked: a vendored node_modules or .git in a pack.
  const files = await filesUnder(path.join(projectPath, 'src/art'), (name) => !isBundledArtPath(`src/art/${name}`, false))
  const reached = (file: string, nested: boolean): boolean => isBundledArtPath(`src/art/${file}`, nested)
  return {
    bundled: files.filter((file) => reached(file, subfolders)),
    unbundled: new Set(files.filter((file) => !reached(file, subfolders)).map((file) => `src/art/${file}`)),
    templateGlob: withArtSubfolders(main) !== null,
  }
}

/** What a missing-reference message adds when the file is there but the Project's glob skips it. */
export function artGlobHint(value: string, files: ProjectArtFiles | undefined): string {
  if (!files?.unbundled.has(value)) return ''
  return files.templateGlob
    ? " The file exists, but src/main.ts globs './art/*', which skips subfolders: change that glob to './art/**/*'."
    : " The file exists, but src/main.ts does not bundle it: glob './art/**/*' there."
}
