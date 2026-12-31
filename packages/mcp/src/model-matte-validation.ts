// Matte option validation for 3D Models (issue #502).
import { readModelMatte } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import type { ValidationFinding } from './validation-context.js'

/** `invalid-model-matte`: a `matte` field that is not a boolean, which the engine takes as false. */
export function modelMatteFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const { problem } = readModelMatte(objectRecord(props).matte)
  return problem ? [{ severity: 'error', code: 'invalid-model-matte', message: `Model "${ref}": ${problem}.`, file, ref }] : []
}
