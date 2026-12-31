// The lighter versions of a Model and its draw distance (issue #487, ADR 0082), read by the engine's own rule.
import { readDrawDistance, readLighterVersions, type SceneComponentJson } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { hasSkeleton, type ModelSite, type OverriddenComponents } from './model-copies-validation.js'
import { add, type ValidationContext, type ValidationFinding } from './validation-context.js'

/** `invalid-model-versions`: a `lighter` or a `drawDistance` that the engine cannot read, and so draws the Model as if it were not there. */
export function modelVersionsFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const { lighter = [], drawDistance = 0 } = objectRecord(props)
  const messages = [
    { what: 'draws no lighter version', problem: readLighterVersions(lighter).problem },
    { what: 'has no draw distance', problem: readDrawDistance(drawDistance).problem },
  ]
  return messages.flatMap(({ what, problem }) =>
    problem === null ? [] : [{ severity: 'error' as const, code: 'invalid-model-versions' as const, message: `Model "${ref}" ${what}: ${problem}.`, file, ref }])
}

/** What keeps a Model of a file, with no copies, from its lighter versions: only its own file moves. */
function whyDrawnWhole(src: string, animated: boolean, context: ValidationContext): string | null {
  if (hasSkeleton(src, context)) return `"${src}" has a skeleton, and only that file is animated`
  return animated ? `the Animator beside it moves only "${src}"` : null
}

/**
 * The lighter versions that the engine reads and does not draw, all of them
 * warnings, since it draws a heavier one in their place: the ones of a Model
 * that moves and a version with a skeleton (`animated-model-versions`), and the
 * ones of a basic shape (`model-versions-ignored`). Copies of a file with a
 * skeleton are an error of their own.
 */
export function checkModelVersions(components: readonly SceneComponentJson[], { file, ref }: ModelSite, context: ValidationContext): void {
  const { src, lighter, copies = '' } = objectRecord(components.find(({ type }) => type === 'Model')?.props)
  const { versions } = readLighterVersions(lighter)
  if (versions.length === 0) return
  if (typeof src !== 'string' || src === '') {
    add(context, 'warning', 'model-versions-ignored', `Model "${ref}" has lighter versions and no src: a basic shape has none, so they are ignored.`, file, ref)
    return
  }
  const why = copies === '' ? whyDrawnWhole(src, components.some(({ type }) => type === 'Animator'), context) : null
  if (why !== null) {
    add(context, 'warning', 'animated-model-versions', `Model "${ref}" does not use its lighter versions: ${why}, so its own file is drawn at any distance, up to its drawDistance.`, file, ref)
    return
  }
  for (const version of versions.filter((each) => hasSkeleton(each.src, context))) {
    add(context, 'warning', 'animated-model-versions', `Model "${ref}" does not draw its lighter version "${version.src}", which has a skeleton: the version before it is drawn instead.`, file, ref)
  }
}

/** The fields of a Model that say whether it draws its lighter versions. */
const VERSION_FIELDS = ['src', 'copies', 'lighter'] as const

/** An instance of a prefab, or of one of its children, and the components it adds to it. */
interface ChangedComponents extends OverriddenComponents {
  readonly inline: readonly SceneComponentJson[]
}

/** The same for an entity of a scene, unless it is its prefab's Model as it is, which the prefab answers for. */
export function checkChangedVersions(entity: ChangedComponents, site: ModelSite, context: ValidationContext): void {
  const patch = objectRecord(entity.overrides.Model)
  const changes = VERSION_FIELDS.some((field) => Object.hasOwn(patch, field)) || entity.inline.some(({ type }) => type === 'Model' || type === 'Animator')
  if (changes) checkModelVersions(entity.effective(), site, context)
}
