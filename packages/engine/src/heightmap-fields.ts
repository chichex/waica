import type { ParamSpec } from './component.js'

export const HEIGHTMAP_PARAMS = {
  heightmap: { label: 'Heightmap PNG' },
  width: { label: 'Ground width' },
  length: { label: 'Ground length' },
  maxHeight: { label: 'Ground maximum height' },
  texture: { label: 'Ground texture', kind: 'texture' },
  texturePeriod: { label: 'Ground texture period' },
} satisfies Record<string, ParamSpec>

/** Model options that would draw a different surface or that belong to another source. */
const EXCLUDES = ['src', 'shape', 'size', 'copies', 'lighter', 'drawDistance', 'wind', 'windSpeed', 'windMaterials'] as const

export function heightmapConflicts(props: object): string[] {
  return EXCLUDES.filter((key) => Object.hasOwn(props, key))
}

const projectSegments = (value: string): boolean => !/[:?#\\\p{Cc}]/u.test(value) && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

function groundProjectPath(value: string): string | null {
  if (value !== value.trim()) return null
  const relative = value.replace(/^(\.\/|\/)/, '')
  if (!projectSegments(relative)) return null
  try {
    const decoded = decodeURIComponent(relative)
    if (!projectSegments(decoded) || decoded.split('/').length !== relative.split('/').length) return null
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
  const file = groundProjectPath(ref)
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

export interface HeightmapFields {
  heightmap: string
  width: number
  length: number
  maxHeight: number
  color: number
  texture: string
  texturePeriod: number
}

// Keep grid edges distinct and avoid over/underflow in single-precision normals and mesh contact calculations.
const MIN_SIDE = 0.001
const MAX_DIMENSION = 1_000_000

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max
}

function periodFits(period: unknown, width: number, length: number): period is number {
  if (typeof period !== 'number' || !Number.isFinite(period) || period <= 0) return false
  return [width, length].every((side) => inRange(side / period, 0.000001, 1_000_000))
}

function groundColor(value: unknown): number | null {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return Number.parseInt(value.slice(1), 16)
  return inRange(value, 0, 0xffffff) && Number.isInteger(value) ? value : null
}

type HeightmapResult = { fields: HeightmapFields; problem: null } | { fields: null; problem: string }
const problem = (message: string): HeightmapResult => ({ fields: null, problem: message })

/** Shared authoring rules for a Model with `heightmap`, after prefab overrides are applied. */
export function readHeightmapFields(props: Partial<Record<keyof HeightmapFields, unknown>>): HeightmapResult {
  const { heightmap, width, length, maxHeight } = props
  if (typeof heightmap !== 'string' || heightmapProjectPath(heightmap) === null) return problem('heightmap must be a project PNG reference')
  if (!inRange(width, MIN_SIDE, MAX_DIMENSION) || !inRange(length, MIN_SIDE, MAX_DIMENSION)) {
    return problem(`width and length must each be ${MIN_SIDE} to ${MAX_DIMENSION} world units`)
  }
  if (!inRange(maxHeight, 0, MAX_DIMENSION)) return problem(`maxHeight must be 0 to ${MAX_DIMENSION} world units`)
  return readGroundMaterial(props, { heightmap, width, length, maxHeight })
}

function isTextureReference(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || value.trim().length > 0)
}

function readGroundMaterial(props: Partial<Record<keyof HeightmapFields, unknown>>, size: Omit<HeightmapFields, 'color' | 'texture' | 'texturePeriod'>): HeightmapResult {
  const { color: authoredColor = 0xffffff, texture = '', texturePeriod = 1 } = props
  const color = groundColor(authoredColor)
  if (color === null) return problem('color must be #rrggbb or a 0xrrggbb integer')
  if (!isTextureReference(texture)) return problem('texture must be a texture reference or empty')
  if (texture && Object.hasOwn(props, 'color')) return problem('use either color or texture, not both')
  if (!periodFits(texturePeriod, size.width, size.length)) return problem('texturePeriod must be positive and keep the repeated UVs representable')
  return { fields: { ...size, color, texture, texturePeriod }, problem: null }
}
