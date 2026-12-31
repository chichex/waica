// The copies of a Model (issue #482, ADR 0078), read by the engine's own rule.
import { readModelCopies, type SceneComponentJson } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { add, type ValidationContext, type ValidationFinding } from './validation-context.js'

/** `invalid-model-copies`: a `copies` that the engine cannot read, naming the first copy that is wrong. It then draws none of them. */
export function modelCopiesFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const { copies = '' } = objectRecord(props)
  const { problem } = readModelCopies(copies)
  if (problem === null) return []
  return [{ severity: 'error', code: 'invalid-model-copies', message: `Model "${ref}": no copy is drawn, because of its copies: ${problem}.`, file, ref }]
}

/** `skinned-model-copies`: copies of a file with a skeleton, which the engine does not draw. */
export function checkSkinnedCopies(component: SceneComponentJson, { file, ref }: { file: string; ref: string }, context: ValidationContext): void {
  if (component.type !== 'Model') return
  const { src, copies = '' } = objectRecord(component.props)
  if (copies === '' || typeof src !== 'string' || !context.modelBones.get(src)?.size) return
  const message = `Model "${ref}" has copies of "${src}", which has a skeleton: copies are not animated, so none is drawn. Use a file without one, or a Model for each.`
  add(context, 'error', 'skinned-model-copies', message, file, ref)
}
