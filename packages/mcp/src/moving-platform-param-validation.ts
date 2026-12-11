import { MovingPlatform } from '@waica/behaviors'
import { objectRecord } from './component-metadata.js'
import { specProblems, toFindings } from './physics-param-validation.js'
import type { ValidationFinding } from './validation-context.js'

/**
 * The authored MovingPlatform params it cannot travel by (issue #315): a
 * `path` that is not a list of at least one `[x, y]` pair of finite numbers
 * (the runtime skips such points, so the platform would stand still or take
 * a shorter path than authored), a `speed` or `pause` outside the bounds
 * `MovingPlatform.params` declares, and a `loop` that is not true or false
 * (a string would be truthy at runtime, `"false"` included).
 */
export function movingPlatformParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const record = objectRecord(props)
  const problems = specProblems(MovingPlatform, record, ['loop'])
  if (Object.hasOwn(record, 'loop') && typeof record.loop !== 'boolean') {
    problems.push(['loop', `loop must be true or false; got ${JSON.stringify(record.loop) ?? String(record.loop)}.`])
  }
  return toFindings(problems, { code: 'invalid-moving-platform-param', component: 'MovingPlatform', file, ref })
}
