/**
 * How a Project's art reaches its build (ADR 0049): `src/main.ts` globs
 * `src/art/` and maps each file to a URL, so a path the glob does not match
 * never loads. Shared by the editor's pickers and the MCP validator.
 */

const ART_DIR = 'src/art/'

/** What to change when an existing art file is outside the Project's glob. */
export function unbundledArtHint(templateGlob: boolean): string {
  return templateGlob
    ? " The file exists, but src/main.ts globs './art/*', which skips subfolders: change that glob to './art/**/*'."
    : " The file exists, but src/main.ts does not bundle it: glob './art/**/*' there."
}

/** Texture references are exact for bundled art, and URLs for served files. */
export interface ProjectTexturePaths {
  art: ReadonlySet<string>
  served: ReadonlySet<string>
}

/** Image formats an HTML image element can decode for an ordinary texture. */
export const PROJECT_TEXTURE_FILE_RE = /\.(png|jpe?g|webp|gif|avif|svg)$/i

export const OUTSIDE_TEXTURE_URL_RE = /^(https?:|data:|\/\/)/i

export function servedTexturePath(ref: string): string {
  const bare = (ref.split(/[?#]/, 1)[0] ?? '').replace(/^(\.?\/)/, '')
  try { return decodeURIComponent(bare) }
  catch { return bare } // A lone '%' is not an escape.
}

export function resolvesProjectTexture(value: string, refs: ProjectTexturePaths): boolean {
  return OUTSIDE_TEXTURE_URL_RE.test(value) || refs.art.has(value) || refs.served.has(servedTexturePath(value))
}

/** WebGPU can copy these textures as black or white; WebGL2 draws them normally. */
export function sixteenBitTextureWarning({ value, where, label = value }: { value: string; where: string; label?: string }, refs: Pick<ProjectTexturePaths, 'art'> & { sixteenBit: ReadonlySet<string> }): string | undefined {
  const { art, sixteenBit } = refs
  if (OUTSIDE_TEXTURE_URL_RE.test(value) || !sixteenBit.has(art.has(value) ? value : servedTexturePath(value))) return undefined
  return `${where} is "${label}", a PNG of 16 bits per channel, which a browser may draw black or white on WebGPU: save it with 8.`
}

export function projectTextureHint(value: string, refs: ProjectTexturePaths): string {
  if (value.startsWith('public/') && refs.served.has(value.slice('public/'.length))) {
    return ' The game does not resolve "public/" paths (files under public/ are served from the site root): move it to src/art/.'
  }
  const wanted = value.replace(/^\//, '').toLowerCase()
  const match = [...refs.art, ...refs.served].find((ref) => ref.toLowerCase() === wanted)
  return match ? ` Paths are case-sensitive: did you mean "${match}"?` : ''
}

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
