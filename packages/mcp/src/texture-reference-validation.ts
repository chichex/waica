import type { ArchetypeArt, ParamSpec, SceneComponentJson } from '@waica/engine'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { objectRecord } from './component-metadata.js'
import { filesDirectlyIn } from './param-reference-resolution.js'
import { add, type ValidationContext } from './validation-context.js'

/** What a browser decodes in an `<img>`, which is how the engine loads a texture. */
const IMAGE_FILE_RE = /\.(png|jpe?g|webp|gif|avif|svg)$/i

/** A url that leaves the Project; whether it answers is not something a file check can know. */
const OUTSIDE_URL_RE = /^(https?:|data:|\/\/)/i

/** Every texture value that resolves, plus the images under public/ by the path they are served at. */
export interface TextureRefs {
  /** The archetype's image art uris and the "src/art/<file>" project paths. */
  art: ReadonlySet<string>
  /** Images under public/, without the "public/" prefix. */
  served: ReadonlySet<string>
}

/**
 * The textures a Project can reach at run time. `src/art/` is not recursive,
 * as the generated main.ts globs `./art/*` (see projectSoundRefs). Vite also
 * serves public/ from the site root, so an image there loads by that path.
 */
export async function projectTextureRefs(
  projectPath: string,
  art: readonly ArchetypeArt[],
): Promise<TextureRefs> {
  const refs = new Set(art.filter((entry) => entry.kind === 'image').map((entry) => entry.uri))
  for (const file of await filesDirectlyIn(path.join(projectPath, 'src/art'))) {
    if (IMAGE_FILE_RE.test(file)) refs.add(`src/art/${file}`)
  }
  return { art: refs, served: await servedImages(path.join(projectPath, 'public')) }
}

async function servedImages(directory: string): Promise<ReadonlySet<string>> {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true, recursive: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set()
    throw error
  }
  const images = entries.filter((entry) => entry.isFile() && IMAGE_FILE_RE.test(entry.name))
  return new Set(
    images.map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')),
  )
}

function resolvesTexture(value: string, refs: TextureRefs): boolean {
  return OUTSIDE_URL_RE.test(value) || refs.art.has(value) || refs.served.has(value.replace(/^\//, ''))
}

/** What most likely went wrong: another letter case, or the "public/" prefix a served path never has. */
function textureHint(value: string, refs: TextureRefs): string {
  if (value.startsWith('public/') && refs.served.has(value.slice('public/'.length))) {
    return ' The game does not resolve "public/" paths (files under public/ are served from the site root): move it to src/art/.'
  }
  const wanted = value.replace(/^\//, '').toLowerCase()
  const match = [...refs.art, ...refs.served].find((ref) => ref.toLowerCase() === wanted)
  return match ? ` Paths are case-sensitive: did you mean "${match}"?` : ''
}

/**
 * Whether a param holds textures: it declares `kind: 'texture'`, or it is an
 * AnimatedSprite's `extraSheets`, which is a list and so has no ParamSpec.
 */
export function holdsTexture(componentType: string, param: string, spec: ParamSpec | undefined): boolean {
  return spec?.kind === 'texture' || (componentType === 'AnimatedSprite' && param === 'extraSheets')
}

/** The texture values such a param holds, each under the name a finding reports: itself, or one per extra sheet. */
function textureValues(componentType: string, param: string, value: unknown): [string, unknown][] {
  if (componentType !== 'AnimatedSprite' || param !== 'extraSheets') return [[param, value]]
  if (!Array.isArray(value)) return []
  return value.map((sheet, index) => [`extraSheets[${index}].texture`, objectRecord(sheet).texture])
}

export interface TextureParamCheck {
  component: SceneComponentJson
  params: Readonly<Record<string, ParamSpec>>
  /** The class defaults, which stand for a param the component does not write. */
  defaults: Readonly<Record<string, unknown>>
  /** Restricts the check to these param names; undefined checks them all. */
  only?: ReadonlySet<string>
  file: string
}

/**
 * Reports `missing-texture` for every texture a component authors that the
 * game could not load: at run time it only shows as a missing sprite. Empty
 * means "no texture" (the flat color) and is fine.
 */
export function checkTextureParams(check: TextureParamCheck, context: ValidationContext): void {
  const { component, params, defaults, only, file } = check
  const props = objectRecord(component.props)
  for (const param of new Set([...Object.keys(params), ...Object.keys(props)])) {
    if (only && !only.has(param)) continue
    const authored = Object.hasOwn(props, param) ? props[param] : defaults[param]
    if (!holdsTexture(component.type, param, Object.hasOwn(params, param) ? params[param] : undefined)) continue
    for (const [name, value] of textureValues(component.type, param, authored)) {
      reportMissingTexture({ componentType: component.type, name, value, file }, context)
    }
  }
}

function reportMissingTexture(
  found: { componentType: string; name: string; value: unknown; file: string },
  context: ValidationContext,
): void {
  const { componentType, name, value, file } = found
  if (typeof value !== 'string' || value === '' || resolvesTexture(value, context.textureRefs)) return
  add(
    context,
    'error',
    'missing-texture',
    `Component "${componentType}" param "${name}" references missing texture "${value}".${textureHint(value, context.textureRefs)}`,
    file,
    `${componentType}.${name}`,
  )
}
