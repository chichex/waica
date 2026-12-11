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

/**
 * The authored Tilemap params its Tall Tiles cannot draw as written (issue
 * #288, ADR 0041): `tallTiles` that is not a list of `{ tile, height }` with
 * whole numbers, a repeated tile (only its first entry draws), a tile outside
 * the sheet or stacked above its top row (judged only where the same props
 * give `cols` and `rows`), and a `tallLayer` that is not a finite number.
 */
export function tilemapParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const record = objectRecord(props)
  const problems = tallTileProblems(record.tallTiles, sheetOf(record)).map((message): [string, string] => ['tallTiles', message])
  const { tallLayer } = record
  if (Object.hasOwn(record, 'tallLayer') && !(typeof tallLayer === 'number' && Number.isFinite(tallLayer))) {
    problems.push(['tallLayer', `tallLayer must be a number; got ${shown(tallLayer)}.`])
  }
  return toFindings(problems, { code: 'invalid-tilemap-param', component: 'Tilemap', file, ref })
}
