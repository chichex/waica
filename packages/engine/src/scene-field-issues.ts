/**
 * What the scene validators share (the camera, orbit, render and simulation
 * blocks): the issue they report and how a message quotes a JSON value. A
 * leaf module, so the orbit fields can use them without importing the
 * perspective camera that imports them.
 */

/** One field of a scene's render, camera or entity transform that is invalid, for validate_project: an error unless it is a `'warning'`. */
export interface SceneFieldIssue {
  field: string
  message: string
  /** A field the runtime accepts as written but adjusts (a clamp): reported as a warning. */
  severity?: 'warning'
}

/** A value as a message quotes it, even if a JSON object shadows its own conversion methods. */
export function shown(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value)
  try {
    return String(value)
  } catch {
    return '[object]'
  }
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
