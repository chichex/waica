import { isFiniteNumber, shown } from './scene-field-issues.js'
import { block, type SceneRenderIssue } from './scene-render-fields.js'

/** A resolved 3D depth of field effect; null focus follows the camera's aim. */
export interface DepthOfFieldEffect {
  focusDistance: number | null
  maxRadius: number
}

export const DEPTH_OF_FIELD_MAX_RADIUS = 12
export const DEPTH_OF_FIELD_DEFAULTS: Readonly<DepthOfFieldEffect> = { focusDistance: null, maxRadius: 6 }

const FIELD = 'render.post.depthOfField'
function readFocus(value: unknown, fallback: number | null, issues: SceneRenderIssue[]): number | null | undefined {
  if (value === undefined) return fallback
  if (isFiniteNumber(value) && value > 0) return value
  issues.push({ field: `${FIELD}.focusDistance`, message: `${FIELD}.focusDistance must be a finite number above 0; got ${shown(value)}.` })
  return undefined
}

function readRadius(value: unknown, fallback: number, issues: SceneRenderIssue[]): number | undefined {
  if (value === undefined) return fallback
  if (isFiniteNumber(value) && value >= 0 && value <= DEPTH_OF_FIELD_MAX_RADIUS) return value
  issues.push({ field: `${FIELD}.maxRadius`, message: `${FIELD}.maxRadius must be a number from 0 to ${DEPTH_OF_FIELD_MAX_RADIUS}; got ${shown(value)}.` })
  return undefined
}

/** Resolve the scene block or a live patch. An invalid patch is ignored as a whole; null focus is live-only. */
function readDepthOfField(
  value: unknown, current: DepthOfFieldEffect | null, live: boolean,
): { effect: DepthOfFieldEffect | null; issues: SceneRenderIssue[] } {
  const issues: SceneRenderIssue[] = []
  const options = block({ depthOfField: value }, FIELD, issues)
  if (!options) return { effect: current, issues }
  const from = current ?? DEPTH_OF_FIELD_DEFAULTS
  const focusDistance = live && options.focusDistance === null ? null : readFocus(options.focusDistance, from.focusDistance, issues)
  const maxRadius = readRadius(options.maxRadius, from.maxRadius, issues)
  const effect = focusDistance === undefined || maxRadius === undefined ? current : { focusDistance, maxRadius }
  return { effect, issues }
}

export function resolveDepthOfField(value: unknown): DepthOfFieldEffect | null {
  return readDepthOfField(value, null, false).effect
}

export function patchDepthOfField(value: unknown, current: DepthOfFieldEffect | null): DepthOfFieldEffect | null {
  return value === null ? null : readDepthOfField(value, current, true).effect
}

export function depthOfFieldIssues(value: unknown): SceneRenderIssue[] {
  return readDepthOfField(value, null, false).issues
}
