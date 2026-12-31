import { gltfClipNames, type ArchetypeArt, type SceneComponentJson } from '@waica/engine'
import { joinedClips, validateAnimationFiles, type ModelFacts } from './animation-files-validation.js'
import { blendNamesOf, validateBlendClips, validateBlendShapes, validateClipFades } from './animator-blend-validation.js'
import { validateLayerReferences, validateLayerShapes } from './animator-layer-validation.js'
import { animationFilesOf, pairableNodes, validateAnimationFileEntries, validateBoneMaps, type AnimationFileEntry } from './bone-map-validation.js'
import { objectRecord } from './component-metadata.js'
import { validateRootBoneName, validateRootBoneValue, validateRootMotionClips, validateRootMotionValues } from './root-motion-validation.js'
import { add, type ValidationContext, type ValidationFinding } from './validation-context.js'

/**
 * The clip names of the project's and the archetype's model files (issue
 * #166 CA-9, issue #202), from their glTF documents as `projectModelDocuments`
 * reads them once, by the same keys. A file that could not be read is absent
 * from the map, so the clip checks stay quiet and only `missing-model` speaks
 * for it.
 */
export function projectModelClips(documents: ReadonlyMap<string, Record<string, unknown>>): ReadonlyMap<string, readonly string[]> {
  return new Map([...documents].map(([key, document]) => [key, gltfClipNames(document)]))
}

/** The active archetype's stock art and its package root, whose assets/ holds the files. */
export interface ArchetypeModels {
  readonly root: string
  readonly art: readonly ArchetypeArt[]
}

/** The `src` of the entity's Model, when it names a file; undefined for a primitive or no Model. */
export function modelSrcOf(components: readonly SceneComponentJson[]): string | undefined {
  const model = components.find((component) => component.type === 'Model')
  const src = objectRecord(model?.props).src
  return typeof src === 'string' && src ? src : undefined
}

/**
 * The clips of the glb an Animator's sibling Model names and of its animation
 * files (issue #441): undefined when the entity has no Animator, no Model
 * file, or a file whose clips are unknown (absent or unreadable).
 */
function animatorGlbClips(components: readonly SceneComponentJson[], context: ModelFacts): ReadonlySet<string> | undefined {
  if (!components.some((component) => component.type === 'Animator')) return undefined
  const src = modelSrcOf(components)
  const props = animatorProps(components)
  return src === undefined ? undefined : joinedClips({ src, files: animationFilesOf(props), rootBone: props.rootBone }, context)?.clips
}

/** The Animator's own props, an empty record without one. */
function animatorProps(components: readonly SceneComponentJson[]): Record<string, unknown> {
  return objectRecord(components.find((component) => component.type === 'Animator')?.props)
}

/** The clips an Animator can play (issue #205): the glbs', then its blends, which `play` and a state's `clip` accept like clips. */
export interface AnimatorPlayable {
  /** Each of them and whether it loops: a glb clip unless its `clips` override says `loop: false`, a blend always (it never ends). */
  readonly loops: ReadonlyMap<string, boolean>
  /** The blends among them; a blend named like a clip of the glb is that clip. */
  readonly blends: ReadonlySet<string>
}

/** What an Animator can play; undefined when the glbs' clips are unknown (see animatorGlbClips). */
export function animatorPlayable(components: readonly SceneComponentJson[], context: ModelFacts): AnimatorPlayable | undefined {
  const glb = animatorGlbClips(components, context)
  if (!glb) return undefined
  const props = animatorProps(components)
  const overrides = objectRecord(props.clips)
  const blends = new Set(blendNamesOf(props).filter((name) => !glb.has(name)))
  const loops = new Map([...glb].map((name) => [name, objectRecord(overrides[name]).loop !== false]))
  for (const blend of blends) loops.set(blend, true)
  return { loops, blends }
}

/** One place an Animator is checked: a prefab or a scene entity, by the file and the ref findings cite. */
interface AnimatorScope {
  readonly file: string
  readonly ref: string
  readonly context: ValidationContext
  /** On a scene entity, which of its own props it changes (see animatorPropsChanged); a prefab checks them all. */
  readonly changed?: AnimatorPropsChanged
}

/** Which of the Animator's own props a scene entity changes against its prefab, and whether it changes the files its clips come from: the checks that read only those rerun only for them. */
export interface AnimatorPropsChanged {
  readonly clips: boolean
  readonly blends: boolean
  readonly layers: boolean
  readonly rootBone: boolean
  readonly model: boolean
  /** An inline Model, or an override of `Model.src` or of `animationFiles`: another skeleton, or another clip behind a name. */
  readonly files: boolean
}

/** A prefab, or an entity with an Animator of its own: every prop is checked. */
const EVERY_PROP: AnimatorPropsChanged = { clips: true, blends: true, layers: true, rootBone: true, model: true, files: true }

/**
 * The composition an Animator needs, judged per scene entity like the physics
 * composition (`physicsCompositionFindings`): a Model with a src beside it,
 * from the entity or its prefab, else `animator-without-model`. Never judged
 * on the prefab alone: an instance can complete it with a `Model.src`
 * override or an inline Model (review of PR #168).
 */
export function animatorCompositionFindings(components: readonly SceneComponentJson[], file: string, ref: string): ValidationFinding[] {
  if (!components.some((component) => component.type === 'Animator') || modelSrcOf(components) !== undefined) return []
  return [{ severity: 'error', code: 'animator-without-model', message: `Entity "${ref}" has an Animator but no Model with a src beside it; nothing plays.`, file, ref }]
}

/** The override keys of an Animator's siblings that change which clips it can play and how; any other override keeps the prefab's result. */
const ANIMATOR_CLIP_KEYS: Readonly<Record<string, readonly string[]>> = { Model: ['src'], Animator: ['initialClip', 'clips', 'blends', 'layers', 'animationFiles', 'rootBone'] }

/**
 * Whether a scene entity changes the clips its Animator plays against its
 * prefab: an inline Model or Animator, or an override of a key in
 * ANIMATOR_CLIP_KEYS. Otherwise the prefab-level clip findings stand alone.
 */
export function changesAnimatorClips(inline: readonly SceneComponentJson[], overrides: Record<string, unknown>): boolean {
  return (
    inline.some((component) => Object.hasOwn(ANIMATOR_CLIP_KEYS, component.type)) ||
    Object.entries(overrides).some(([type, patch]) => (ANIMATOR_CLIP_KEYS[type] ?? []).some((key) => Object.hasOwn(objectRecord(patch), key)))
  )
}

/**
 * Which of the Animator's own props a scene entity changes: all with an
 * inline Animator (its prefab never checked this one), else the ones its
 * overrides name.
 */
export function animatorPropsChanged(inline: readonly SceneComponentJson[], overrides: Record<string, unknown>): AnimatorPropsChanged {
  if (inline.some((component) => component.type === 'Animator')) return EVERY_PROP
  const patch = objectRecord(overrides.Animator)
  const model = inline.some((component) => component.type === 'Model') || Object.hasOwn(objectRecord(overrides.Model), 'src')
  const changes = (key: string): boolean => Object.hasOwn(patch, key)
  return { clips: changes('clips'), blends: changes('blends'), layers: changes('layers'), rootBone: changes('rootBone'), model, files: model || changes('animationFiles') }
}

/**
 * An Animator's clip references (issue #166 CA-9): its `initialClip` and
 * every key of its `clips` overrides must be clips of the file its Model
 * names, clips of its animation files or blends of its own (`missing-clip`,
 * errors: both are explicit names); its animation files (issue #441) and the
 * bone maps they name (issue #449), its per-clip fades, its blends (issue
 * #205), its layers (issue #460) and its root motion (issue #347) are checked too. Checked on a prefab, and on a scene entity only when it
 * changes those clips (`changesAnimatorClips`), where the fades and the
 * `rootMotion` values rerun only for a changed `clips`, the blends' shapes
 * only for changed `blends`, the layers' only for changed `layers`, the
 * animation files only for a changed file, and
 * root motion against the files for either a changed `clips` or a changed file
 * (`changed`). A sibling StateMachine's state clips are checked by
 * validateStateMachines.
 */
export function validateAnimatorClips(components: readonly SceneComponentJson[], scope: AnimatorScope): void {
  if (!components.some((component) => component.type === 'Animator')) return
  const props = animatorProps(components)
  const changed = scope.changed ?? EVERY_PROP
  validateOwnProps(props, changed, scope)
  const src = modelSrcOf(components)
  if (src === undefined) return
  const spec = { src, files: animationFilesOf(props), rootBone: props.rootBone }
  validateModelBindings(spec, changed, scope)
  const joined = joinedClips(spec, scope.context)
  if (!joined) return
  validateClipReferences(props, joined.clips, scope)
  validateLayerReferences(props, { clips: joined.clips, bones: pairableNodes(src, scope.context) }, scope)
  if (changed.clips || changed.files || changed.rootBone) validateRootMotionClips(props, { model: joined.rootMotion, clips: joined.clips }, scope)
}

/** Model checks that do not wait for the joined set of clips. */
function validateModelBindings(spec: { src: string; files: readonly AnimationFileEntry[]; rootBone: unknown }, changed: AnimatorPropsChanged, scope: AnimatorScope): void {
  if (changed.rootBone || changed.model) validateRootBoneName(spec.rootBone, spec.src, scope)
  if (changed.files) {
    validateBoneMaps(spec.src, spec.files, scope)
    validateAnimationFiles(spec, scope)
  }
}

/** What the Animator's props say on their own, whatever its Model: the ones a scene entity changes, or all of them on a prefab. */
function validateOwnProps(props: Record<string, unknown>, changed: AnimatorPropsChanged, scope: AnimatorScope): void {
  if (changed.clips) {
    validateClipFades(props, scope)
    validateRootMotionValues(props, scope)
  }
  if (changed.rootBone) validateRootBoneValue(props.rootBone, scope)
  if (changed.blends) validateBlendShapes(props, scope)
  if (changed.layers) validateLayerShapes(props, scope)
  if (changed.files) validateAnimationFileEntries(props, scope)
}

/** The Animator's names against the glbs' clips: its blends' points, its `initialClip` and its `clips` keys (`missing-clip`). */
function validateClipReferences(props: Record<string, unknown>, glb: ReadonlySet<string>, scope: AnimatorScope): void {
  const { file, context } = scope
  validateBlendClips(props, glb, scope)
  const clips = new Set([...glb, ...blendNamesOf(props)])
  const initial = props.initialClip
  if (typeof initial === 'string' && initial && !clips.has(initial)) {
    add(context, 'error', 'missing-clip', `Animator initialClip names missing animation clip "${initial}".`, file, 'Animator.initialClip')
  }
  for (const name of Object.keys(objectRecord(props.clips))) {
    if (clips.has(name)) continue
    add(context, 'error', 'missing-clip', `Animator clips override names missing animation clip "${name}".`, file, `Animator.clips.${name}`)
  }
}
