import { tallTileProblems } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { toFindings } from './physics-param-validation.js'
import type { ValidationFinding } from './validation-context.js'

const shown = (value: unknown): string => JSON.stringify(value) ?? String(value)

/** The sheet the same props slice, when they give both its columns and rows; an override may give neither. */
function sheetOf(record: Record<string, unknown>): { cols: number; rows: number } | undefined {
  const { cols, rows } = record
  return typeof cols === 'number' && typeof rows === 'number' ? { cols, rows } : undefined
}

/** Whether a value is a list of whole tile numbers from 0, as `oneWayTiles` has to be for its cells to match. */
const isTileList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((tile) => typeof tile === 'number' && Number.isInteger(tile) && tile >= 0)

/**
 * The authored Tilemap params its Tall Tiles cannot draw as written (issue
 * #288, ADR 0041): `tallTiles` that is not a list of `{ tile, height }` with
 * whole numbers, a repeated tile (only its first entry draws), a tile outside
 * the sheet or stacked above its top row (judged only where the same props
 * give `cols` and `rows`), and a `tallLayer` that is not a finite number.
 * Also a `oneWayTiles` that is not a list of whole tile numbers (issue #342):
 * no cell would match a string such as `"2"`, so none would be one-way.
 */
export function tilemapParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const record = objectRecord(props)
  const problems = tallTileProblems(record.tallTiles, sheetOf(record)).map((message): [string, string] => ['tallTiles', message])
  const { tallLayer, oneWayTiles } = record
  if (Object.hasOwn(record, 'tallLayer') && !(typeof tallLayer === 'number' && Number.isFinite(tallLayer))) {
    problems.push(['tallLayer', `tallLayer must be a number; got ${shown(tallLayer)}.`])
  }
  if (Object.hasOwn(record, 'oneWayTiles') && !isTileList(oneWayTiles)) {
    problems.push(['oneWayTiles', `oneWayTiles must be a list of whole tile numbers from 0; got ${shown(oneWayTiles)}.`])
  }
  return toFindings(problems, { code: 'invalid-tilemap-param', component: 'Tilemap', file, ref })
}
