import type { ParamSpec } from './component.js'
import { inGroundRange, MAX_GROUND_DIMENSION, readGroundLayer, readGroundMaterials, type GroundLayerFields, type GroundMaterialField, type GroundMaterialFields } from './ground-material-fields.js'

export const HEIGHTMAP_PARAMS = {
  heightmap: { label: 'Heightmap PNG' },
  width: { label: 'Ground width' },
  length: { label: 'Ground length' },
  maxHeight: { label: 'Ground maximum height' },
  texture: { label: 'Ground texture', kind: 'texture' },
  texturePeriod: { label: 'Ground texture period' },
  groundMaterials: { label: 'Ground materials' },
} satisfies Record<string, ParamSpec>

/** Model options that would draw a different surface or that belong to another source. */
const EXCLUDES = ['src', 'shape', 'size', 'copies', 'lighter', 'drawDistance', 'wind', 'windSpeed', 'windMaterials'] as const

export function heightmapConflicts(props: object): string[] {
  return EXCLUDES.filter((key) => Object.hasOwn(props, key))
}

const projectSegments = (value: string, textureFilename = false): boolean =>
  !(textureFilename ? /[:\\\p{Cc}]/u : /[:?#\\\p{Cc}]/u).test(value) && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

function groundProjectPath(value: string, textureFilename = false): string | null {
  if (value !== value.trim()) return null
  const relative = value.replace(/^(\.\/|\/)/, '')
  if (!projectSegments(relative)) return null
  try {
    const decoded = decodeURIComponent(relative)
    if (!projectSegments(decoded, textureFilename) || decoded.split('/').length !== relative.split('/').length) return null
    if (value.startsWith('src/art/')) return value
    if (decoded.startsWith('public/')) return null
    return `public/${decoded}`
  } catch {
    return null
  }
}

/** Where a heightmap reference names a Project file, or null for a URL or an unsafe path. */
export function heightmapProjectPath(value: unknown): string | null {
  return typeof value === 'string' && /\.png$/i.test(value) ? groundProjectPath(value) : null
}

/** The editor indexes served art by its on-disk path; a game can just fetch the original served URL. */
export function resolveGroundAsset(ref: string, resolve: (ref: string) => string): string {
  const url = resolve(ref)
  if (url !== ref) return url
  // Percent-encoded URL delimiters may be literal characters in served texture filenames.
  const file = groundProjectPath(ref, true)
  if (!file?.startsWith('public/')) return ref
  const served = resolve(file)
  return served === file ? ref : served
}

/** A label for inspection or diagnostics, never a URL, query string or inline payload. */
export function heightmapLabel(value: unknown): string {
  return typeof value === 'string' && heightmapProjectPath(value) !== null ? value.slice(0, 256) : '(invalid project PNG reference)'
}

/** Decorative textures use the normal texture loader, but diagnostics do not show URLs. */
export function groundTextureLabel(value: string): string {
  const relative = value.replace(/^(\.\/|\/)/, '')
  if (projectSegments(relative) || /^waica:[\w./-]+$/.test(value)) return value.slice(0, 256)
  return '(texture reference omitted)'
}

export interface HeightmapFields extends GroundLayerFields {
  heightmap: string
  width: number
  length: number
  maxHeight: number
  groundMaterials?: GroundMaterialFields
}

// Keep grid edges distinct and avoid over/underflow in single-precision normals and mesh contact calculations.
const MIN_SIDE = 0.001

export interface GroundMaterialIssue { field: GroundMaterialField; message: string }

/** The Model prop a problem of the ground itself is about; the materials' problems name theirs in `materialIssue`. */
export type GroundBaseField = 'heightmap' | 'width' | 'length' | 'maxHeight' | 'color' | 'texture' | 'texturePeriod'

type HeightmapResult = { fields: HeightmapFields; problem: null; field?: never; materialIssue?: never }
  | { fields: null; problem: string; field?: GroundBaseField; materialIssue?: GroundMaterialIssue }
const problem = (message: string, field: GroundBaseField): HeightmapResult => ({ fields: null, problem: message, field })
const isSide = (value: unknown): value is number => inGroundRange(value, MIN_SIDE, MAX_GROUND_DIMENSION)

/** Wording shared by the file validator and the Inspector. */
export const GROUND_PNG_MISSING = 'missing or not a regular file inside the project'
export const GROUND_PNG_UNREADABLE = 'could not read project PNG'
export const groundPngUnbundled = (hint: string): string => `not bundled by the project.${hint}`
export const groundFieldProblem = (entity: string, why: string): string => `Ground on "${entity}": ${why}.`
export const groundPngProblem = (entity: string, ref: string, why: string): string => `Ground on "${entity}": "${heightmapLabel(ref)}": ${why}`

/** Shared authoring rules for a Model with `heightmap`, after prefab overrides are applied. */
export function readHeightmapFields(props: Partial<Record<keyof HeightmapFields, unknown>>): HeightmapResult {
  const { heightmap, width, length, maxHeight } = props
  if (typeof heightmap !== 'string' || heightmapProjectPath(heightmap) === null) return problem('heightmap must be a project PNG reference', 'heightmap')
  if (!isSide(width) || !isSide(length)) {
    return problem(`width and length must each be ${MIN_SIDE} to ${MAX_GROUND_DIMENSION} world units`, isSide(width) ? 'length' : 'width')
  }
  if (!inGroundRange(maxHeight, 0, MAX_GROUND_DIMENSION)) return problem(`maxHeight must be 0 to ${MAX_GROUND_DIMENSION} world units`, 'maxHeight')
  const size = { heightmap, width, length, maxHeight }
  const base = readGroundLayer(props, size, true)
  if ('message' in base) return problem(base.message, base.field)
  if (!Object.hasOwn(props, 'groundMaterials')) return { fields: { ...size, ...base }, problem: null }
  const groundMaterials = readGroundMaterials(props.groundMaterials, size, heightmapProjectPath)
  if ('message' in groundMaterials) return { fields: null, problem: groundMaterials.message, materialIssue: groundMaterials }
  return { fields: { ...size, ...base, groundMaterials }, problem: null }
}
