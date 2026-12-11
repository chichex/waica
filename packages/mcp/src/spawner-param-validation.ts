import { Spawner } from '@waica/behaviors'
import { objectRecord } from './component-metadata.js'
import { specProblems, toFindings } from './physics-param-validation.js'
import type { ValidationFinding } from './validation-context.js'

/**
 * The authored Spawner params it cannot use (issue #201): an `offset` that is
 * not three finite numbers (a string or a number would spawn at NaN or throw
 * every step), and an interval, a count or a range outside the bounds
 * `Spawner.params` declares.
 */
export function spawnerParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const problems = specProblems(Spawner, objectRecord(props), [])
  return toFindings(problems, { code: 'invalid-spawner-param', component: 'Spawner', file, ref })
}
