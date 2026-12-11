/**
 * How a Project's art reaches its build (ADR 0049): `src/main.ts` globs
 * `src/art/` and maps each file to a URL, so a path the glob does not match
 * never loads. Shared by the editor's pickers and the MCP validator.
 */

const ART_DIR = 'src/art/'

/** A glob string that reaches into the subfolders of src/art/. */
const RECURSIVE_GLOB_RE = /['"`](?:\.\/|\/src\/)art\/\*\*(?:\/|['"`])/

/** The one-level glob that Projects made before ADR 0049 carry. */
const FLAT_GLOB_RE = /(import\.meta\.glob(?:<string>)?\(\s*)(['"])\.\/art\/\*\2/

const COMMENT_LINE_RE = /^\s*(?:\/\/|\/\*|\*)/

/** Whether this `src/main.ts` bundles the art in subfolders of src/art/. */
export function globsArtSubfolders(mainSource: string): boolean {
  return mainSource.split('\n').some((line) => !COMMENT_LINE_RE.test(line) && RECURSIVE_GLOB_RE.test(line))
}

/** `mainSource` with the one-level art glob made recursive; null when it holds none. */
export function withArtSubfolders(mainSource: string): string | null {
  return FLAT_GLOB_RE.test(mainSource) ? mainSource.replace(FLAT_GLOB_RE, '$1$2./art/**/*$2') : null
}

/** Whether the build resolves this project path; `subfolders` is what globsArtSubfolders said. */
export function isBundledArtPath(path: string, subfolders: boolean): boolean {
  if (!path.startsWith(ART_DIR)) return false
  const segments = path.slice(ART_DIR.length).split('/')
  // Vite's glob skips dot entries and node_modules.
  if (segments.some((segment) => segment.startsWith('.') || segment === 'node_modules')) return false
  return subfolders || segments.length === 1
}
