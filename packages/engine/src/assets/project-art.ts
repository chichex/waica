/**
 * How a Project's art reaches its build (ADR 0049): `src/main.ts` globs
 * `src/art/` and maps each file to a URL, so a path the glob does not match
 * never loads. Shared by the editor's pickers and the MCP validator.
 */

const ART_DIR = 'src/art/'

/** A glob string that reaches into the subfolders of src/art/. */
const RECURSIVE_GLOB_RE = /['"`](?:\.\/|\/src\/)art\/\*\*(?:\/|['"`])/

/** The one-level glob that Projects made before ADR 0049 carry. */
const FLAT_GLOB_RE = /(import\.meta\.glob(?:<string>)?\(\s*)(['"])\.\/art\/\*\2/g

/**
 * A string, kept as the first group, or a comment. Strings are matched first, so
 * the "//" of a url and the "/*" of a glob open no comment.
 */
const STRING_OR_COMMENT_RE = /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g

const withoutComments = (source: string): string => source.replace(STRING_OR_COMMENT_RE, (_match, text?: string) => text ?? '')

/** Whether this `src/main.ts` bundles the art in subfolders of src/art/. */
export function globsArtSubfolders(mainSource: string): boolean {
  return RECURSIVE_GLOB_RE.test(withoutComments(mainSource))
}

/** `mainSource` with the one-level art glob made recursive; null when it holds none. */
export function withArtSubfolders(mainSource: string): string | null {
  // A commented-out copy is rewritten along with the live line, and alone it is nothing to rewrite.
  if (withoutComments(mainSource).search(FLAT_GLOB_RE) === -1) return null
  return mainSource.replace(FLAT_GLOB_RE, '$1$2./art/**/*$2')
}

/** Whether the build resolves this project path; `subfolders` is what globsArtSubfolders said. */
export function isBundledArtPath(path: string, subfolders: boolean): boolean {
  if (!path.startsWith(ART_DIR)) return false
  const segments = path.slice(ART_DIR.length).split('/')
  // Vite's glob skips dot entries and node_modules.
  if (segments.some((segment) => segment.startsWith('.') || segment === 'node_modules')) return false
  return subfolders || segments.length === 1
}
