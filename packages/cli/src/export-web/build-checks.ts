import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

/** One file of a web build: its path inside the build, `/`-separated, and its size. */
export interface BuiltFile {
  path: string
  bytes: number
}

/** How many files, how many bytes in all and per file, and how long a path an HTML game's zip may hold. */
export interface ItchLimits {
  files: number
  totalBytes: number
  fileBytes: number
  pathLength: number
}

/**
 * itch.io's limits on an HTML game's zip, after extraction, as its creator
 * docs state them (itch.io/docs/creators/html5, read 2026-12-10). Megabytes
 * are taken as 10^6 bytes, the stricter reading.
 */
export const ITCH_LIMITS: ItchLimits = { files: 1000, totalBytes: 500_000_000, fileBytes: 200_000_000, pathLength: 240 }

/**
 * Every file of the build in `dir`, sorted. Throws when the build has no
 * index.html at its root: a web host opens that file first, and itch.io
 * looks for it there in the zip.
 */
export async function listWebBuild(dir: string): Promise<BuiltFile[]> {
  if (!existsSync(path.join(dir, 'index.html'))) {
    throw new Error("the Project's vite build wrote no index.html at the root of its output, which a web host opens first")
  }
  const files: BuiltFile[] = []
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = path.join(entry.parentPath, entry.name)
    files.push({ path: path.relative(dir, file).split(path.sep).join('/'), bytes: (await stat(file)).size })
  }
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

/**
 * What in the build itch.io would refuse, one line each; none for a build it
 * takes. The build stays valid for any other host, so these are warnings.
 */
export function itchLimitWarnings(files: readonly BuiltFile[], limits: ItchLimits = ITCH_LIMITS): string[] {
  const warnings: string[] = []
  if (files.length > limits.files) {
    warnings.push(`the build holds ${files.length} files; itch.io takes at most ${limits.files} in an HTML game's zip`)
  }
  const total = files.reduce((sum, file) => sum + file.bytes, 0)
  if (total > limits.totalBytes) {
    warnings.push(`the build is ${megabytes(total)}; itch.io takes at most ${megabytes(limits.totalBytes)} once extracted`)
  }
  for (const file of files) {
    if (file.bytes > limits.fileBytes) {
      warnings.push(`${file.path} is ${megabytes(file.bytes)}; itch.io takes at most ${megabytes(limits.fileBytes)} per file`)
    }
    if (file.path.length > limits.pathLength) {
      warnings.push(`${file.path} is ${file.path.length} characters long; itch.io takes at most ${limits.pathLength} per path`)
    }
  }
  return warnings
}

/** A string literal holding a path from the site's root, in any of the quotes a minifier writes; `//host/…` is not one. */
const ROOT_LITERAL = /[`'"]\/([^`'"\s/][^`'"\s]*)[`'"]/g

/** The engine's params file: a Project made before ADR 0039 asks for it from the root even when public/ has none yet. */
const PARAMS_FILE = 'waica.params.json'

function rootUrlWarning(page: string, url: string): string {
  if (url === PARAMS_FILE) {
    return (
      `${page} loads '/${PARAMS_FILE}' from the root of the site, so on a host that serves the game from a folder, ` +
      `as itch.io does, it starts without its params: in src/main.ts, load \`\${import.meta.env.BASE_URL}${PARAMS_FILE}\` instead`
    )
  }
  return (
    `${page} asks for '/${url}' from the root of the site, so on a host that serves the game from a folder, ` +
    `as itch.io does, that request fails: ask for \`\${import.meta.env.BASE_URL}${url}\` instead`
  )
}

/**
 * A file of the build asked for by a URL from the root of the site, as a game
 * asks for a file of its public/ folder with `'/levels/1.json'`, or as a
 * Project made before ADR 0039 loads `'/waica.params.json'`. A host that serves
 * the build from a folder, as itch.io does, answers 404 there, and
 * `game.loadParams` then keeps the defaults without a word. One warning per
 * built script or page and file it names.
 */
export async function rootUrlWarnings(dir: string, files: readonly BuiltFile[]): Promise<string[]> {
  const served = new Set([PARAMS_FILE, ...files.map((file) => file.path)])
  const warnings: string[] = []
  for (const file of files) {
    if (!/\.(js|html)$/.test(file.path)) continue
    const text = await readFile(path.join(dir, file.path), 'utf8')
    const named = new Set([...text.matchAll(ROOT_LITERAL)].flatMap(([, url]) => (url !== undefined && served.has(url) ? [url] : [])))
    for (const url of [...named].sort()) warnings.push(rootUrlWarning(file.path, url))
  }
  return warnings
}
