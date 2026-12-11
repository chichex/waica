import type { StatValue } from '../stats.js'

/** A JSON value a Save can hold: what `saves.data` and a component's `saveState()` are made of. */
export type SaveValue = null | boolean | number | string | SaveValue[] | { [key: string]: SaveValue }

/** One entity's saved component state (ADR 0037). */
export interface SavedEntity {
  /**
   * The entity's name from the scene root: a single name while entities have
   * no parents. Entity parenting (issue #299) puts its ancestors' names
   * first, so the format already names a child among same-named siblings.
   */
  path: string[]
  /** componentName → what that component's `saveState()` returned. */
  components: Record<string, SaveValue>
}

/** The engine's save envelope; it changes only when this file's shape does. */
export const SAVE_FORMAT = 1

/** A Save: what `game.saves.capture()` returns and a Save Slot holds, as JSON. */
export interface SaveFile {
  waicaSave: typeof SAVE_FORMAT
  /** The game's own save version it was written at (`SaveOptions.version`). */
  version: number
  /** When it was written, ISO 8601 on the player's clock: for a load menu, never for game logic. */
  savedAt: string
  /** The live scene's name, or null when none was loaded. */
  scene: string | null
  stats: Record<string, StatValue>
  /** Game-defined progress (`game.saves.data`). */
  data: Record<string, SaveValue>
  entities: SavedEntity[]
}

/** Takes a save written at version n to version n + 1. */
export type SaveMigration = (save: SaveFile) => SaveFile

/** What reading a slot's text came to: a current-version Save, or why there is none. */
export type ParsedSave = { ok: true; save: SaveFile } | { ok: false; reason: string }

export interface SaveVersioning {
  /** The version this build writes and reads up to. */
  version: number
  migrations: Readonly<Record<number, SaveMigration>>
}

const SLOT = /^[a-z0-9][a-z0-9_-]{0,63}$/
/** Device names Windows reserves whatever the extension: `nul.json` there is the NUL device, never a file. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/

/**
 * A Save Slot name: 1 to 64 lowercase letters, digits, `-` and `_`, starting
 * with a letter or a digit, and not a device name Windows reserves (`con`,
 * `nul`, `com1`…). Lowercase only, so two slots never share one file on a
 * case-insensitive disk (Windows, macOS).
 */
export function isSaveSlot(slot: unknown): slot is string {
  return typeof slot === 'string' && SLOT.test(slot) && !WINDOWS_DEVICE.test(slot)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** An object literal's kind: JSON writes a Map, a Set or a class instance as something else, losing it. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Whether `value` reads back from JSON as it is: null, a string, a boolean, a finite number, or arrays and plain objects of those. */
export function isSaveValue(value: unknown): value is SaveValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isSaveValue)
  return isPlainRecord(value) && Object.values(value).every(isSaveValue)
}

function isStatValue(value: unknown): value is StatValue {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
}

function isSavedEntity(value: unknown): value is SavedEntity {
  if (!isRecord(value) || !isRecord(value['components'])) return false
  const path = value['path']
  return Array.isArray(path) && path.length > 0 && path.every((name) => typeof name === 'string') && isSaveValue(value['components'])
}

/** Why `value` is not a SaveFile's body (scene, stats, data, entities), or null when it is one. */
function shapeProblem(value: Record<string, unknown>): string | null {
  const scene = value['scene']
  if (scene !== null && typeof scene !== 'string') return 'its scene is not a name'
  if (typeof value['savedAt'] !== 'string') return 'it has no savedAt'
  const stats = value['stats']
  if (!isRecord(stats) || !Object.values(stats).every(isStatValue)) return 'its stats are not numbers, strings or booleans'
  const data = value['data']
  if (!isRecord(data) || !isSaveValue(data)) return 'its data is not a JSON object'
  const entities = value['entities']
  if (!Array.isArray(entities) || !entities.every(isSavedEntity)) return 'its entities are not { path, components } entries'
  return null
}

function isWholeVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

/** Why `value` is not a Save this build can read at `current`, or null when it is one. */
function saveProblem(value: unknown, current: number): string | null {
  if (!isRecord(value)) return 'it is not a JSON object'
  const format = value['waicaSave']
  if (typeof format === 'number' && format > SAVE_FORMAT) return `it was written by a newer engine (save format ${format})`
  if (format !== SAVE_FORMAT) return 'it is not a waica save'
  const version = value['version']
  if (!isWholeVersion(version)) return 'its version is not a whole number from 1'
  if (version > current) return `it was written by a newer version of the game (save version ${version}; this build reads up to ${current})`
  return shapeProblem(value)
}

/** A SaveFile at any version up to `current`: the checks saveProblem names, as a type guard. */
function isSaveFile(value: unknown, current: number): value is SaveFile {
  return saveProblem(value, current) === null
}

/** Runs every migration from the save's version up to `versioning.version`, checking the shape after each. */
function migrate(save: SaveFile, versioning: SaveVersioning): ParsedSave {
  let current = save
  for (let from = save.version; from < versioning.version; from += 1) {
    const step = versioning.migrations[from]
    let next: unknown
    try {
      next = step ? step(structuredClone(current)) : current
    } catch (error) {
      return { ok: false, reason: `its migration from version ${from} threw (${error instanceof Error ? error.message : String(error)})` }
    }
    // The version is the step's, whatever the migration wrote.
    const stamped = typeof next === 'object' && next !== null ? { ...next, waicaSave: SAVE_FORMAT, version: from + 1 } : next
    if (!isSaveFile(stamped, versioning.version)) {
      return { ok: false, reason: `after the migration from version ${from}, ${saveProblem(stamped, versioning.version) ?? 'it is not a save'}` }
    }
    current = stamped
  }
  return { ok: true, save: current }
}

/**
 * Reads a slot's text as a Save at `versioning.version`: parsed, checked, and
 * migrated one version at a time. A save from a newer engine or a newer game
 * version is refused rather than guessed at.
 */
export function parseSave(text: string, versioning: SaveVersioning): ParsedSave {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'it is not JSON' }
  }
  try {
    if (!isSaveFile(value, versioning.version)) return { ok: false, reason: saveProblem(value, versioning.version) ?? 'it is not a save' }
    return migrate(value, versioning)
  } catch (error) {
    // A pathologically nested value can exhaust the stack in the checks above.
    return { ok: false, reason: `it could not be checked (${error instanceof Error ? error.message : String(error)})` }
  }
}
