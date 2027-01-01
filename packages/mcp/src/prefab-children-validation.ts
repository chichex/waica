import { entityTransformIssues, prefabChildrenOf, type PrefabChildJson, type PrefabJson, type SceneComponentJson, type SceneSpace } from '@waica/engine'
import { animatorCompositionFindings, animatorPropsChanged, changesAnimatorClips, validateAnimatorClips } from './animator-validation.js'
import { entityWiringFindings, prefabWiringFindings } from './behavior-wiring-validation.js'
import { objectRecord } from './component-metadata.js'
import { checkComponentParams, overrideParamFindings } from './component-param-findings.js'
import { checkComponent, componentList, validateComponentUpdateSchedule, validateParamReferences } from './component-validation.js'
import { checkHeightmaps } from './heightmap-validation.js'
import { checkOverriddenCopies } from './model-copies-validation.js'
import { checkChangedVersions, checkModelVersions } from './model-versions-validation.js'
import { inheritedPlatformPathFindings } from './moving-platform-param-validation.js'
import { physicsCompositionFindings } from './physics-param-validation.js'
import { validateRagdoll } from './ragdoll-validation.js'
import { sceneTransitionOverrideFindings, validatePrefabSceneTransition } from './scene-transition-validation.js'
import { validatePrefabNesting } from './scene-nesting-validation.js'
import { changesStateBehavior, validateStateMachines } from './state-machine-validation.js'
import { prefabTilemapTransformFindings } from './tilemap-transform-validation.js'
import { add, type LooseSceneEntity, type ValidationContext, type ValidationFinding } from './validation-context.js'

// A prefab's children (issue #362, ADR 0061): the shape of its `children`
// list, how they nest under its root, each one's components checked as a
// prefab's own are, and on each scene instance what each child ends up with,
// its child overrides included, checked as a scene entity's components are.

/** The prefab file under validation. */
export interface PrefabSubject {
  readonly prefab: PrefabJson
  readonly file: string
  readonly ref: string
}

/** Fields of a scene entry a prefab's child does not take: a child holds its own components and names no prefab. */
const SCENE_ONLY_FIELDS = ['prefab', 'overrides', 'childOverrides', 'folder'] as const

/** Why one entry of `children` is no child the engine spawns as written, or null when it is one. */
function childShapeProblem(entry: unknown): string | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return 'is not an object; it is skipped'
  const record = objectRecord(entry)
  if (typeof record.name !== 'string' || record.name === '') return 'has no name; it is skipped'
  const sceneOnly = SCENE_ONLY_FIELDS.filter((field) => Object.hasOwn(record, field))
  if (sceneOnly.length > 0) return `sets ${sceneOnly.map((field) => `"${field}"`).join(', ')}, which a child does not take: it holds its own components, and they are ignored`
  return null
}

/** The `children` list's shape: a list, of named objects without scene-only fields; and a name two children share. */
function validateChildrenShape({ prefab, file, ref }: PrefabSubject, context: ValidationContext): void {
  const raw: unknown = prefab.children
  if (!Array.isArray(raw)) {
    add(context, 'error', 'invalid-prefab-child', `Prefab "${ref}" has "children" that is not a list; it holds no children.`, file, ref)
    return
  }
  const seen = new Set<string>()
  raw.forEach((entry: unknown, index) => {
    const problem = childShapeProblem(entry)
    const name = objectRecord(entry).name
    const label = typeof name === 'string' && name !== '' ? `"${name}"` : `child[${index}]`
    if (problem !== null) add(context, 'error', 'invalid-prefab-child', `Prefab "${ref}": its child ${label} ${problem}.`, file, ref)
    if (typeof name !== 'string' || name === '') return
    if (seen.has(name)) {
      add(context, 'warning', 'duplicate-child-name', `Prefab "${ref}" has several children named "${name}": a parent and a child override reach the first.`, file, name)
    }
    seen.add(name)
  })
}

/** One child's components, checked as a prefab's own are, its findings under its name. */
function validateChildComponents(child: PrefabChildJson, file: string, context: ValidationContext): void {
  const components = componentList(child.components)
  const ref = child.name
  for (const component of components) {
    checkComponent(component, file, ref, context)
    checkComponentParams(component, { file, ref }, context)
  }
  if (context.manifest.space === '3d') validateRagdoll(components, { file, ref, scale: child.scale, template: true }, context)
  checkHeightmaps(components, { file, ref, transform: child }, context)
  checkModelVersions(components, { file, ref }, context)
  validateParamReferences(components.map((component) => ({ component })), components, file, context)
  validateAnimatorClips(components, { file, ref, context })
  validateStateMachines(components, file, ref, context)
  validateComponentUpdateSchedule(components, file, ref, context)
  context.findings.push(...prefabWiringFindings(components, { file, ref, space: context.manifest.space }, context))
}

/** Each child's own SceneTransition, checked as a prefab's own is: a scene the Project does not have, an `interact` trigger with no Interactable beside it. */
export function prefabChildSceneTransitionFindings(prefab: PrefabJson, file: string, knownScenes: ReadonlySet<string>): ValidationFinding[] {
  return prefabChildrenOf(prefab).flatMap((child) => validatePrefabSceneTransition(child, file, child.name, knownScenes))
}

/**
 * A prefab's children (ADR 0061): the shape of the list (`invalid-prefab-child`,
 * `duplicate-child-name`), how they nest under its root, in its archetype's
 * space (`missing-parent`, `parent-cycle`, `ambiguous-parent`, `unknown-bone`,
 * `parented-rigid-body`), each one's transform (and a Tilemap's, which
 * ignores it: `tilemap-transform-ignored`), and each one's components.
 */
export function validatePrefabChildren(subject: PrefabSubject, context: ValidationContext): void {
  const { prefab, file, ref } = subject
  if (prefab.children === undefined) return
  validateChildrenShape(subject, context)
  const children = prefabChildrenOf(prefab)
  const root = { entity: { name: ref, components: componentList(prefab.components) }, ref }
  validatePrefabNesting(root, children, {
    file,
    space: context.manifest.space,
    context,
    componentsOf: (entity: LooseSceneEntity) => componentList(entity.components),
  })
  context.findings.push(...prefabTilemapTransformFindings(children, file, ref))
  for (const child of children) {
    for (const issue of entityTransformIssues(child)) {
      add(context, 'error', 'invalid-entity-transform', `Child "${child.name}" of prefab "${ref}": ${issue.message}`, file, child.name)
    }
    validateChildComponents(child, file, context)
  }
}

/** A scene instance under validation, with the prefab it names. */
export interface InstanceSubject {
  readonly entity: LooseSceneEntity
  readonly entityRef: string
  readonly prefab: PrefabJson
  readonly prefabRef: string
  readonly file: string
}

/** What checking an instance's children reads of its scene: the scene's space and the Project's scenes. */
export interface InstanceScope {
  readonly space: SceneSpace
  readonly knownScenes: ReadonlySet<string>
  readonly context: ValidationContext
}

/** One child of an instance: what its child override patches (component type → props), and the components it ends up with. */
interface InstanceChild {
  readonly child: PrefabChildJson
  readonly patches: Record<string, unknown>
  readonly merged: SceneComponentJson[]
}

/** A child's components with an instance's patches on top. */
function mergedComponents(child: PrefabChildJson, patches: Record<string, unknown>): SceneComponentJson[] {
  return componentList(child.components).map((component) => ({ type: component.type, props: { ...objectRecord(component.props), ...objectRecord(patches[component.type]) } }))
}

/**
 * What a child override changes on one child, checked as a scene entity's
 * overrides are: the props against their params and the refs they name, a
 * component the child lacks, and the copies, the lighter versions, the clips, the state machine, the
 * wiring and the SceneTransition it changes. A plain child keeps its prefab's findings.
 */
function validateOverriddenChild(subject: InstanceSubject, { child, patches, merged }: InstanceChild, scope: InstanceScope): void {
  const { file, entityRef, prefabRef } = subject
  const { context, space } = scope
  const ref = `${entityRef} › ${child.name}`
  context.findings.push(...overrideParamFindings(patches, { file, ref, space }))
  const types = new Set(merged.map((component) => component.type))
  for (const type of Object.keys(patches).filter((each) => !types.has(each))) {
    add(context, 'warning', 'override-key-not-in-prefab', `Child override "${type}" of "${child.name}" is not a component of that child in prefab "${prefabRef}".`, file, prefabRef)
  }
  if (Object.hasOwn(patches, 'Model')) checkHeightmaps(merged, { file, ref, space, transform: child }, context)
  const changed = merged.filter((component) => Object.hasOwn(patches, component.type))
  validateParamReferences(changed.map((component) => ({ component, only: new Set(Object.keys(objectRecord(patches[component.type]))) })), merged, file, context)
  context.findings.push(...entityWiringFindings({ inline: [], overrides: patches, effective: () => merged }, { file, ref, space }, context))
  context.findings.push(...sceneTransitionOverrideFindings(patches.SceneTransition, merged, { ref, file, knownScenes: scope.knownScenes }))
  if (changesStateBehavior([], patches)) validateStateMachines(merged, file, ref, context)
  if (space === '3d') {
    const instance = { inline: [], overrides: patches, effective: () => merged }
    checkOverriddenCopies(instance, { file, ref }, context)
    checkChangedVersions(instance, { file, ref }, context)
  }
  if (space === '3d' && changesAnimatorClips([], patches)) validateAnimatorClips(merged, { file, ref, context, changed: animatorPropsChanged([], patches) })
}

/**
 * The children an instance spawns (ADR 0061), checked as scene entities are
 * on what they end up with: a child override that names no child of the
 * prefab (`override-key-not-in-prefab`), what each override changes, and in
 * 3D each child's physics and Animator composition, which only an instance
 * settles, since a child override can complete it.
 */
export function validateInstanceChildren(subject: InstanceSubject, scope: InstanceScope): void {
  const overrides = objectRecord(subject.entity.childOverrides)
  const children = prefabChildrenOf(subject.prefab)
  for (const name of Object.keys(overrides).filter((each) => !children.some((child) => child.name === each))) {
    add(scope.context, 'warning', 'override-key-not-in-prefab', `Child override "${name}" names no child of prefab "${subject.prefabRef}".`, subject.file, subject.prefabRef)
  }
  const reached = new Set<string>()
  for (const child of children) {
    // An override reaches the first child of its name, as the engine applies it.
    const patches = reached.has(child.name) || !Object.hasOwn(overrides, child.name) ? {} : objectRecord(overrides[child.name])
    reached.add(child.name)
    const merged = mergedComponents(child, patches)
    if (Object.keys(patches).length > 0) validateOverriddenChild(subject, { child, patches, merged }, scope)
    const ref = `${subject.entityRef} › ${child.name}`
    const platform = merged.find(({ type }) => type === 'MovingPlatform')
    scope.context.findings.push(...inheritedPlatformPathFindings(platform?.props, patches.MovingPlatform, { file: subject.file, ref, space: scope.space }))
    if (scope.space !== '3d') continue
    validateRagdoll(merged, { file: subject.file, ref, scale: child.scale }, scope.context)
    scope.context.findings.push(...physicsCompositionFindings(merged, subject.file, ref), ...animatorCompositionFindings(merged, subject.file, ref))
  }
}
