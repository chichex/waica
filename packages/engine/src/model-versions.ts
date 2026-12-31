// Which version of a Model is drawn at each distance from the camera (issue #487, ADR 0082): how the lighter versions and
// the draw distance of a scene are read, and the choice, the same for a Model that draws one and for each of its copies.
import type { ListItemSpec } from './component.js'
import { isFiniteNumber, isRecord, shown } from './model-copies.js'

/** A lighter version of a Model: another file, drawn instead of the Model's own from some distance on. */
export interface LighterVersion {
  /** A `waica:` uri or project path to a `.glb` / `.gltf`; one with an empty text is left out. */
  readonly src: string
  /** How far the camera is from the origin of what is drawn, in world units, when this version takes over. */
  readonly from: number
}

const NEW_VERSION: LighterVersion = { src: '', from: 30 }

/** What `Model.params` says of each item of `lighter`. */
export const LIGHTER_VERSION_ITEM = {
  params: {
    src: { label: 'File', kind: 'model' },
    from: { label: 'From distance', min: 0, step: 1 },
  },
  value: { ...NEW_VERSION },
} satisfies ListItemSpec

export interface LighterVersionsRead {
  /** The one drawn nearest to the camera first; none when there is a problem. */
  readonly versions: readonly LighterVersion[]
  /** What is wrong and in which version, such as `version 2 of 3 has no src that names a file`; null when nothing is. */
  readonly problem: string | null
}

export interface DrawDistanceRead {
  /** From how far on nothing is drawn; Infinity when it is drawn at any distance, which a problem leaves too. */
  readonly distance: number
  readonly problem: string | null
}

const isDistance = (value: unknown): value is number => isFiniteNumber(value) && value >= 0

/** An entry of the list, with the distance of a new one if it leaves it out, or what is wrong with it. */
function versionOf(entry: unknown): LighterVersion | string {
  if (Array.isArray(entry)) return 'is a list and not a { src, from }'
  if (!isRecord(entry)) return `is ${shown(entry)} and not a { src, from }`
  const stray = Object.keys(entry).find((field) => !Object.hasOwn(NEW_VERSION, field))
  if (stray !== undefined) return `has a field ${shown(stray)}, which is neither src nor from`
  const { src, from = NEW_VERSION.from } = entry
  if (typeof src !== 'string') return 'has no src that names a file'
  return isDistance(from) ? { src, from } : `has ${shown(from)} where a distance of 0 or more goes`
}

/**
 * Reads `Model.lighter`. It never throws: anything that is not a list, and a
 * single bad entry, is a `problem` and leaves no version at all, so the Model
 * is drawn whole at any distance. The versions may come in any order.
 */
export function readLighterVersions(value: unknown): LighterVersionsRead {
  if (!Array.isArray(value)) return { versions: [], problem: `it must be a list of versions; got ${shown(value)}` }
  const entries = Array.from(value, versionOf)
  const versions: LighterVersion[] = []
  for (const [index, entry] of entries.entries()) {
    if (typeof entry === 'string') return { versions: [], problem: `version ${index + 1} of ${entries.length} ${entry}` }
    if (entry.src !== '') versions.push(entry)
  }
  return { versions: versions.sort((one, other) => one.from - other.from), problem: null }
}

/** Reads `Model.drawDistance`, where 0 sets no limit. It never throws: with a `problem` there is no limit either, so the mistake hides nothing. */
export function readDrawDistance(value: unknown): DrawDistanceRead {
  if (!isDistance(value)) return { distance: Infinity, problem: `it must be a distance of 0 or more; got ${shown(value)}` }
  return { distance: value === 0 ? Infinity : value, problem: null }
}

/** Where each version of a Model takes over from the one before it. */
export interface VersionLimits {
  /** The `from` of each lighter version, the nearest first. */
  readonly starts: readonly number[]
  /** From here on none is drawn. */
  readonly end: number
}

/** A version of a Model: 0 is its own file or shape, 1 the lighter version nearest to the camera, and so on; null is none of them. */
export type VersionPlace = number | null

/** The part of a limit that the camera has to come back within for the version before it to return: without it, a camera that stays at the limit would flicker. */
const RETURN = 0.95

/** The version for a distance, given the `current` one, whose limits stay passed until the camera is a little nearer than them. */
export function versionAt(distance: number, { starts, end }: VersionLimits, current: VersionPlace = 0): VersionPlace {
  const last = starts.length + 1
  const isPassed = (from: number, place: number): boolean => distance >= (place <= (current ?? last) ? from * RETURN : from)
  if (isPassed(end, last)) return null
  return starts.filter((from, index) => isPassed(from, index + 1)).length
}

/** The version drawn in place of `place`: itself, or the nearest one before it that has something to draw; null when not even the Model's own has. */
export function readyVersion(place: VersionPlace, isReady: (version: number) => boolean): VersionPlace {
  let version = place ?? -1
  while (version >= 0 && !isReady(version)) version -= 1
  return version < 0 ? null : version
}

/** How many of a Model's copies each version draws, the Model's own first, and how many none does: they are too far, or the Model's own file is not there or has a skeleton. */
export interface DrawnCopies {
  readonly versions: readonly number[]
  readonly none: number
}

/** What a Model draws at its distance from the camera: the place of a version, 0 being its own file or shape, or `none`, also while its own file is not there; with copies, how many of them draw each. */
export type DrawnVersion = number | 'none' | DrawnCopies
