import { PlatformerMotor } from '@waica/behaviors'
import { objectRecord } from './component-metadata.js'
import { specProblems, toFindings } from './physics-param-validation.js'
import type { ValidationFinding } from './validation-context.js'

/**
 * The authored Solid params the 2D solver cannot read (issue #286): a
 * `oneWay` that is not true or false. A string would be truthy at runtime,
 * so even `"false"` would make the Solid one-way.
 */
export function solidParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const record = objectRecord(props)
  if (!Object.hasOwn(record, 'oneWay') || typeof record.oneWay === 'boolean') return []
  const got = JSON.stringify(record.oneWay) ?? String(record.oneWay)
  return toFindings([['oneWay', `oneWay must be true or false; got ${got}.`]], {
    code: 'invalid-solid-param',
    component: 'Solid',
    file,
    ref,
  })
}

/**
 * A PlatformerMotor `maxSlope` that is not a number from 0 to 89 degrees, the
 * range its spec declares (issue #286); at runtime such a value walks no
 * slope. Its older params keep their slider ranges as hints only.
 */
export function platformerMotorParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const skip = Object.keys(PlatformerMotor.params).filter((name) => name !== 'maxSlope')
  return toFindings(specProblems(PlatformerMotor, objectRecord(props), skip), {
    code: 'invalid-platformer-motor-param',
    component: 'PlatformerMotor',
    file,
    ref,
  })
}
