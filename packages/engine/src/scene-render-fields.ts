// What a field of a scene's `render` block may hold: how the runtime reads one, clamped, and how validate_project
// reports one that is not. `scene-render-options.ts` puts them together into lighting and Post Effects.
import { shown } from './scene-field-issues.js'

/** One field of a scene's `render` block that is outside its range, for validate_project. */
export interface SceneRenderIssue {
  field: string
  message: string
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i

/** Each numeric field's range (inference 12). */
const RANGES = {
  'render.lighting.ambient.intensity': [0, 1],
  'render.lighting.environment.intensity': [0, 4],
  'render.lighting.sky.intensity': [0, 4],
  'render.lighting.fog.near': [0, Number.POSITIVE_INFINITY],
  'render.lighting.fog.far': [0, Number.POSITIVE_INFINITY],
  'render.lighting.fog.density': [0, 1],
  'render.post.vignette.intensity': [0, 1],
  'render.post.vignette.radius': [0, 1],
  'render.post.colorGrade.contrast': [0, 2],
  'render.post.colorGrade.saturation': [0, 2],
  'render.post.bloom.intensity': [0, 4],
  'render.post.bloom.radius': [0, 1],
  'render.post.bloom.threshold': [0, Number.POSITIVE_INFINITY],
  'render.post.ambientOcclusion.intensity': [0, 2],
  'render.post.ambientOcclusion.radius': [0, 10],
  'render.post.exposure': [0, 8],
  'render.post.gamma': [0, 4],
} as const satisfies Record<string, readonly [number, number]>

type RangedField = keyof typeof RANGES

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

/** The path of an image; an empty one is none. */
export function isImagePath(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

/** A `#rrggbb` color in lower case, or `fallback` for anything else. */
export function hexColorOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX_COLOR.test(value) ? value.toLowerCase() : fallback
}

/** A finite number clamped to the field's range, or `fallback` for anything else. */
export function rangedOr(value: unknown, field: RangedField, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const [min, max] = RANGES[field]
  return Math.min(max, Math.max(min, value))
}

export function rangeIssue(field: RangedField, value: unknown, issues: SceneRenderIssue[]): void {
  const [min, max] = RANGES[field]
  if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) return
  const range = max === Number.POSITIVE_INFINITY ? `of ${min} or more` : `from ${min} to ${max}`
  issues.push({ field, message: `${field} must be a number ${range}; got ${shown(value)}.` })
}

/** A switch that is present and not a boolean: a string "true" turns nothing on. */
export function switchIssue(field: string, value: unknown, issues: SceneRenderIssue[]): void {
  if (value === undefined || typeof value === 'boolean') return
  issues.push({ field, message: `${field} must be true or false; got ${shown(value)}.` })
}

export function colorIssue(field: string, value: unknown, issues: SceneRenderIssue[]): void {
  if (value === undefined || (typeof value === 'string' && HEX_COLOR.test(value))) return
  issues.push({ field, message: `${field} must be a #rrggbb color; got ${shown(value)}.` })
}

/** An image that is not a path, or an empty one. */
export function imageIssue(field: string, value: unknown, issues: SceneRenderIssue[]): void {
  if (isImagePath(value)) return
  issues.push({ field, message: `${field} must be the path of an image; got ${shown(value)}.` })
}

/** The block at `field` (its last segment, in `parent`), reported when present but not an object. */
export function block(parent: Record<string, unknown>, field: string, issues: SceneRenderIssue[]): Record<string, unknown> | undefined {
  const value = parent[field.slice(field.lastIndexOf('.') + 1)]
  if (value === undefined) return undefined
  if (isRecord(value)) return value
  issues.push({ field, message: `${field} must be an object; got ${shown(value)}.` })
  return undefined
}
