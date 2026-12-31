// The places of a Model's copies (issue #482, ADR 0078): the compact text a scene file holds and the list a game sets
// from code, both read by one rule. It imports nothing, so a script that Node runs by itself can write a scene with it.

type Triple = [number, number, number]

/** One copy of a Model, placed in the frame of the entity that draws it as a scene places an entity. */
export interface ModelCopy {
  readonly position: Readonly<Triple>
  /** Degrees, order XYZ; left out, the copy is not turned. */
  readonly rotation?: Readonly<Triple>
  /** Per axis and never negative; left out, 1. */
  readonly scale?: Readonly<Triple>
}

/** Where a copy stands, with every field given. */
export interface CopyPlace {
  readonly position: Triple
  readonly rotation: Triple
  readonly scale: Triple
}

export interface ModelCopiesRead {
  /** In the order they were written; none when there is a problem. */
  readonly places: readonly CopyPlace[]
  /** What is wrong and in which copy, such as `copy 2 of 5 has 8 numbers instead of 9`; null when nothing is. */
  readonly problem: string | null
}

/** The numbers of a copy: x, y, z, then the rotation and the scale of each axis. */
type Row = [...Triple, ...Triple, ...Triple]

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
export const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isRow = (row: readonly unknown[]): row is Row => row.length === 9 && row.every(isFiniteNumber)

/** A value as a message names it: short, whatever it is. */
export function shown(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value.slice(0, 20))
  if (typeof value === 'number') return String(value)
  return value === null ? 'null' : typeof value
}

/** The numbers of a copy in the text; a word that is not one stays as it is, for `placeOf` to name it. */
function textRow(copy: string): unknown[] {
  const words = copy.split(/\s+/).filter((word) => word !== '')
  return words.map((word) => (Number.isNaN(Number(word)) ? word : Number(word)))
}

/** The numbers of an entry of the list, or what is wrong with its fields. */
function entryRow(entry: unknown): unknown[] | string {
  if (!isRecord(entry)) return `is ${shown(entry)} and not a { position, rotation, scale }`
  const { position, rotation = [0, 0, 0], scale = [1, 1, 1] } = entry
  const fields = { position, rotation, scale }
  const bad = Object.entries(fields).find(([, value]) => !Array.isArray(value) || value.length !== 3)
  return bad ? `has no ${bad[0]} of three numbers` : Object.values(fields).flat()
}

/** Where the nine numbers put a copy, or what is wrong with them. */
function placeOf(row: readonly unknown[]): CopyPlace | string {
  if (row.length !== 9) return `has ${row.length} numbers instead of 9`
  if (!isRow(row)) return `has ${shown(row.find((value) => !isFiniteNumber(value)))} where a finite number goes`
  const [x, y, z, turnX, turnY, turnZ, scaleX, scaleY, scaleZ] = row
  if (Math.min(scaleX, scaleY, scaleZ) < 0) return 'has a negative scale; what is mirrored needs a Model of its own'
  return { position: [x, y, z], rotation: [turnX, turnY, turnZ], scale: [scaleX, scaleY, scaleZ] }
}

/**
 * Reads `Model.copies`, the text of a scene or the list of a game. It never
 * throws: anything else, and a single bad copy, is a `problem` and leaves no
 * place at all, so the mistake shows. In the text the copies are separated by
 * `;` and each is nine numbers separated by spaces, `x y z`, the rotation in
 * degrees (order XYZ) and the scale of each axis. An empty text has no copies:
 * it is how a Model says that it draws one model and not its copies.
 */
export function readModelCopies(value: unknown): ModelCopiesRead {
  if (value === '') return { places: [], problem: null }
  if (typeof value !== 'string' && !Array.isArray(value)) return { places: [], problem: `it must be a text or a list of copies; got ${shown(value)}` }
  const rows = typeof value === 'string' ? value.split(';').map(textRow) : Array.from(value, entryRow)
  const places: CopyPlace[] = []
  for (const [index, row] of rows.entries()) {
    const place = typeof row === 'string' ? row : placeOf(row)
    if (typeof place === 'string') return { places: [], problem: `copy ${index + 1} of ${rows.length} ${place}` }
    places.push(place)
  }
  return { places, problem: null }
}

/** At most four decimals: a tenth of a millimetre when a unit is a metre. */
const rounded = (value: number): string => String(Number(value.toFixed(4)))

/**
 * The text of a scene file for these copies, in their order. Throws a
 * RangeError for a copy that `readModelCopies` would refuse, and for an empty
 * list: no text stands for no copies, since an empty one is a plain Model.
 */
export function writeModelCopies(copies: readonly ModelCopy[]): string {
  const { places, problem } = readModelCopies(copies)
  if (problem !== null) throw new RangeError(`cannot write the copies: ${problem}`)
  if (places.length === 0) throw new RangeError('cannot write the copies: an empty list has no text')
  return places.map(({ position, rotation, scale }) => [...position, ...rotation, ...scale].map(rounded).join(' ')).join(';')
}
