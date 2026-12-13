import { entityTransformIssues, prefabChildrenOf, type PrefabChildJson, type PrefabJson } from '@waica/engine'
import { validateAnimatorClips } from './animator-validation.js'
import { objectRecord } from './component-metadata.js'
import { checkComponentParams, overrideParamFindings } from './component-param-findings.js'
import { checkComponent, componentList, validateComponentUpdateSchedule, validateParamReferences } from './component-validation.js'
import { validatePrefabNesting } from './scene-nesting-validation.js'
import { validateStateMachines } from './state-machine-validation.js'
import { add, type LooseSceneEntity, type ValidationContext } from './validation-context.js'

// A prefab's children (issue #362, ADR 0061): the shape of its `children`
// list, how they nest under its root, each one's components checked as a
// prefab's own are, and the child overrides a scene instance gives them.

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
  validateParamReferences(components.map((component) => ({ component })), components, file, context)
  validateAnimatorClips(components, { file, ref, context })
  validateStateMachines(components, file, ref, context)
  validateComponentUpdateSchedule(components, file, ref, context)
}

/**
 * A prefab's children (ADR 0061): the shape of the list (`invalid-prefab-child`,
 * `duplicate-child-name`), how they nest under its root, in its archetype's
 * space (`missing-parent`, `parent-cycle`, `ambiguous-parent`, `unknown-bone`,
 * `parented-rigid-body`), each one's transform, and each one's components.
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

/** What an instance overrides of one child of its prefab: the child, and its component type → prop → value patches. */
interface ChildOverride {
  readonly child: PrefabChildJson
  readonly patches: Record<string, unknown>
}

/** The props an override changes on one child's components, checked against their params, each ref param it changes resolved. */
function validateOverriddenChild(subject: InstanceSubject, { child, patches }: ChildOverride, context: ValidationContext): void {
  const { file, entityRef, prefabRef } = subject
  const where = `${entityRef} › ${child.name}`
  const components = componentList(child.components)
  context.findings.push(...overrideParamFindings(patches, file, where))
  const types = new Set(components.map((component) => component.type))
  const merged = components.map((component) => ({ type: component.type, props: { ...objectRecord(component.props), ...objectRecord(patches[component.type]) } }))
  for (const type of Object.keys(patches)) {
    if (!types.has(type)) {
      add(context, 'warning', 'override-key-not-in-prefab', `Child override "${type}" of "${child.name}" is not a component of that child in prefab "${prefabRef}".`, file, prefabRef)
    }
  }
  const changed = merged.filter((component) => Object.hasOwn(patches, component.type))
  const entries = changed.map((component) => ({ component, only: new Set(Object.keys(objectRecord(patches[component.type]))) }))
  validateParamReferences(entries, merged, file, context)
}

/**
 * A scene instance's `childOverrides` (ADR 0061): a child the prefab does
 * not have, or a component that child lacks (`override-key-not-in-prefab`),
 * and the overridden props checked as an instance's `overrides` are.
 */
export function validateChildOverrides(subject: InstanceSubject, context: ValidationContext): void {
  const overrides = objectRecord(subject.entity.childOverrides)
  const children = prefabChildrenOf(subject.prefab)
  for (const [name, patches] of Object.entries(overrides)) {
    const child = children.find((each) => each.name === name)
    if (!child) {
      add(context, 'warning', 'override-key-not-in-prefab', `Child override "${name}" names no child of prefab "${subject.prefabRef}".`, subject.file, subject.prefabRef)
      continue
    }
    validateOverriddenChild(subject, { child, patches: objectRecord(patches) }, context)
  }
}
