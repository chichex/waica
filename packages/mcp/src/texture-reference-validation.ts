import { groundTextureLabel, type ArchetypeArt, type ParamSpec, type SceneComponentJson } from '@waica/engine'
import { constants } from 'node:fs'
import { open, realpath, stat, type FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { artGlobHint, filesUnder, projectArtFiles, type ProjectArtFiles } from './art-files.js'
import { objectRecord } from './component-metadata.js'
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
  /** The ones of both, but for the archetype's, that are a PNG of 16 bits per channel. */
  sixteenBit: ReadonlySet<string>
}

/** Where a PNG says its bits per channel: in its first chunk, after the signature. */
const PNG_DEPTH_OFFSET = 24
const PNG_SIGNATURE = '89504e470d0a1a0a'

/** Open only regular files whose resolved path stays inside the Project. */
export async function withProjectImage<T>(project: string, file: string, read: (handle: FileHandle) => Promise<T>): Promise<T | null> {
  const root = await realpath(project)
  const target = await realpath(path.join(root, file)).catch(() => null)
  if (!target) return null
  const relative = path.relative(root, target)
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null
  if (!(await stat(target).catch(() => null))?.isFile()) return null
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!handle) return null
  try {
    return (await handle.stat()).isFile() ? await read(handle) : null
  } finally {
    await handle.close()
  }
}

async function isSixteenBitPng(handle: FileHandle): Promise<boolean> {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(PNG_DEPTH_OFFSET + 1), 0, PNG_DEPTH_OFFSET + 1, 0)
  return bytesRead > PNG_DEPTH_OFFSET && buffer.toString('hex', 0, 8) === PNG_SIGNATURE && buffer[PNG_DEPTH_OFFSET] === 16
}

/** The names of `files`, each with its path relative to the Project, that are such a PNG. */
async function sixteenBitOf(project: string, files: ReadonlyMap<string, string>): Promise<Set<string>> {
  const found = new Set<string>()
  for (const [name, file] of files) {
    if (/\.png$/i.test(file) && await withProjectImage(project, file, isSixteenBitPng)) found.add(name)
  }
  return found
}

/**
 * The textures a Project can reach at run time: the images its build bundles
 * from src/art/ (see projectArtFiles), and, since Vite serves public/ from the
 * site root, the images there by that path.
 */
export async function projectTextureRefs(
  projectPath: string,
  art: readonly ArchetypeArt[],
  files?: ProjectArtFiles,
): Promise<TextureRefs> {
  const refs = new Set(art.filter((entry) => entry.kind === 'image').map((entry) => entry.uri))
  const images = (files ?? (await projectArtFiles(projectPath))).bundled.filter((file) => IMAGE_FILE_RE.test(file)).map((file) => `src/art/${file}`)
  for (const image of images) refs.add(image)
  const served = (await filesUnder(path.join(projectPath, 'public'))).filter((file) => IMAGE_FILE_RE.test(file))
  const onDisk = new Map([
    ...images.map((image): [string, string] => [image, image]),
    ...served.map((file): [string, string] => [file, path.join('public', file)]),
  ])
  return { art: refs, served: new Set(served), sixteenBit: await sixteenBitOf(projectPath, onDisk) }
}

/** The file a served url asks for: without "./" or "/", query or fragment, and percent-decoded. */
function servedPath(value: string): string {
  const bare = (value.split(/[?#]/, 1)[0] ?? '').replace(/^(\.?\/)/, '')
  try {
    return decodeURIComponent(bare)
  } catch {
    // A lone "%" is not an escape: the browser asks for it as written.
    return bare
  }
}

function resolvesTexture(value: string, refs: TextureRefs): boolean {
  // Art is looked up by its exact key in the build; only a served path is a url.
  return OUTSIDE_URL_RE.test(value) || refs.art.has(value) || refs.served.has(servedPath(value))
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
 * means "no texture" (the flat color) and is fine. One that loads but is a PNG
 * of 16 bits per channel is a `texture-16-bit` warning.
 */
export function checkTextureParams(check: TextureParamCheck, context: ValidationContext): void {
  const { component, params, defaults, only, file } = check
  const props = objectRecord(component.props)
  for (const param of new Set([...Object.keys(params), ...Object.keys(props)])) {
    if (only && !only.has(param)) continue
    const authored = Object.hasOwn(props, param) ? props[param] : defaults[param]
    if (!holdsTexture(component.type, param, Object.hasOwn(params, param) ? params[param] : undefined)) continue
    for (const [name, value] of textureValues(component.type, param, authored)) {
      const safeLabel = component.type === 'Model' && typeof value === 'string' ? groundTextureLabel(value) : undefined
      const found = { where: `Component "${component.type}" param "${name}"`, ref: `${component.type}.${name}`, value, file, safeLabel }
      reportTexture(found, context)
    }
  }
}

/**
 * The same for the images of a scene's Environment Light (issue #447) and of its
 * sky (issue #481), the six of a cube map each by its place: at run time the
 * scene only draws without them. An empty one is not a missing file: it is the
 * neutral environment, and in a sky `sceneRenderIssues` reports it.
 */
export function checkSurroundingImages(render: unknown, file: string, context: ValidationContext): void {
  const { environment, sky } = objectRecord(objectRecord(render).lighting)
  const { image, faces } = objectRecord(sky)
  const sides: unknown[] = Array.isArray(faces) ? faces : []
  const images: [string, unknown][] = [
    ['render.lighting.environment.image', objectRecord(environment).image],
    ['render.lighting.sky.image', image],
    ...sides.map((side, index): [string, unknown] => [`render.lighting.sky.faces[${index}]`, side]),
  ]
  for (const [where, value] of images) reportTexture({ where, ref: where, value, file }, context)
}

export function checkGroundLayerTextures(layers: readonly { texture: string }[], site: { file: string; ref: string }, context: ValidationContext): void {
  for (const [index, { texture: value }] of layers.entries()) {
    const ref = `Model.groundMaterials.layers[${index}].texture`
    reportTexture({ where: `Ground on "${site.ref}" param "${ref}"`, ref, file: site.file, value, safeLabel: groundTextureLabel(value) }, context)
  }
}

/** One authored texture value: what holds it, as the message starts, and the finding's `ref`. */
interface AuthoredTexture {
  where: string
  ref: string
  value: unknown
  file: string
  safeLabel?: string
}

/** Chrome cannot copy such an image to the GPU with WebGPU, and shows it black or white; with WebGL2 it does. */
function reportSixteenBits({ where, ref, value, file, safeLabel }:  AuthoredTexture & { value: string }, context: ValidationContext): void {
  const { art, sixteenBit } = context.textureRefs
  if (OUTSIDE_URL_RE.test(value) || !sixteenBit.has(art.has(value) ? value : servedPath(value))) return
  const message = `${where} is "${safeLabel ?? value}", a PNG of 16 bits per channel, which a browser may draw black or white on WebGPU: save it with 8.`
  add(context, 'warning', 'texture-16-bit', message, file, ref)
}

function reportTexture(texture: AuthoredTexture, context: ValidationContext): void {
  const { where, ref, value, file, safeLabel } = texture
  if (typeof value !== 'string' || value === '') return
  if (resolvesTexture(value, context.textureRefs)) {
    reportSixteenBits({ ...texture, value }, context)
    return
  }
  add(
    context,
    'error',
    'missing-texture',
    `${where} references missing texture "${safeLabel ?? value}".${safeLabel && safeLabel !== value ? '' : artGlobHint(value, context.artFiles) || textureHint(value, context.textureRefs)}`,
    file,
    ref,
  )
}
