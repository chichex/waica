// The wind of a Model (issue #490, ADR 0083), read by the engine's own rule.
import { readModelWind } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import type { ValidationFinding } from './validation-context.js'

/** `invalid-model-wind`: a `wind`, a `windSpeed` or a `windMaterials` that the engine cannot read, and so takes as left out. */
export function modelWindFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const { wind, windSpeed, windMaterials } = objectRecord(props)
  return readModelWind({ wind, windSpeed, windMaterials }).problems.map((problem) => (
    { severity: 'error', code: 'invalid-model-wind', message: `Model "${ref}" does not move as it says: ${problem}.`, file, ref }))
}
