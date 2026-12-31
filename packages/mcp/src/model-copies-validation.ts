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

/** Where a Model is written: the file and the carrier that findings cite. */
export interface ModelSite {
  readonly file: string
  readonly ref: string
}

/** Whether the file draws a mesh with a skin, named bones or not; false for one that cannot be read. */
export const hasSkeleton = (src: string, { modelRootMotion }: ValidationContext): boolean => typeof modelRootMotion.get(src)?.automatic?.rootBone === 'string'

/** `skinned-model-copies`: copies of a file with a skeleton, which the engine does not draw. */
export function checkSkinnedCopies(component: SceneComponentJson, { file, ref }: ModelSite, context: ValidationContext): void {
  if (component.type !== 'Model') return
  const { src, copies = '' } = objectRecord(component.props)
  if (copies === '' || typeof src !== 'string' || !hasSkeleton(src, context)) return
  const message = `Model "${ref}" has copies of "${src}", which has a skeleton: copies are not animated, so none is drawn. Use a file without one, or a Model for each.`
  add(context, 'error', 'skinned-model-copies', message, file, ref)
}

/** An instance of a prefab, or of one of its children: what it overrides, by component, and the components it ends up with. */
export interface OverriddenComponents {
  readonly overrides: Record<string, unknown>
  effective(): readonly SceneComponentJson[]
}

/** The same for an instance that changes its Model's file or its copies: the other half is in its prefab, and only together do they tell. */
export function checkOverriddenCopies(instance: OverriddenComponents, site: ModelSite, context: ValidationContext): void {
  const patch = objectRecord(instance.overrides.Model)
  if (!Object.hasOwn(patch, 'src') && !Object.hasOwn(patch, 'copies')) return
  const model = instance.effective().find(({ type }) => type === 'Model')
  if (model) checkSkinnedCopies(model, site, context)
}
