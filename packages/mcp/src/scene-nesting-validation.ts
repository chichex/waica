import { gltfNodeName, gltfNodeNames, prefabChildHierarchy, sceneHierarchy, type SceneComponentJson, type SceneHierarchy, type SceneHierarchyIssue, type SceneSpace } from '@waica/engine'
import { modelSrcOf } from './animator-validation.js'
import { add, type FindingSeverity, type LooseSceneEntity, type ValidationContext } from './validation-context.js'

/**
 * The node names (bones among them) of the project's and the archetype's
 * model files, from their glTF documents as `projectModelDocuments` reads
 * them once, as three's loader keeps them (ADR 0050), by the same keys. A
 * file that could not be read is absent, so the bone check stays quiet.
 */
export function projectModelNodes(documents: ReadonlyMap<string, Record<string, unknown>>): ReadonlyMap<string, readonly string[]> {
  return new Map([...documents].map(([key, document]) => [key, gltfNodeNames(document)]))
}

/** What the nesting checks read of a scene. */
export interface NestingScope {
  readonly file: string
  readonly space: SceneSpace
  readonly context: Pick<ValidationContext, 'findings' | 'modelNodes'>
  /** The components an entity ends up with, its prefab's included. */
  readonly componentsOf: (entity: LooseSceneEntity) => readonly SceneComponentJson[]
}

const SEVERITY: Record<SceneHierarchyIssue['code'], FindingSeverity> = {
  'missing-parent': 'error',
  'parent-cycle': 'error',
  'ambiguous-parent': 'warning',
}

/** What a nesting check is about: a scene's entities, or a prefab's children under its root (ADR 0061). */
interface NestingList {
  /** What one entry is called in a finding: `Entity` or `Child`. */
  readonly noun: string
  /** What an unnamed entry is called, by its index: `entity[2]`. */
  readonly unnamed: string
  /** The space a bone is looked for in, said as a finding says it: `this scene is 2d`. */
  readonly spaceSaid: string
  /** The prefab's root, which every child hangs from that names no parent; null for a scene. */
  readonly root: Named | null
}

const SCENE_LIST = (space: SceneSpace): NestingList => ({ noun: 'Entity', unnamed: 'entity', spaceSaid: `this scene is ${space}`, root: null })

const refOf = (entity: LooseSceneEntity | undefined, index: number, list: Pick<NestingList, 'unnamed'> = { unnamed: 'entity' }): string =>
  typeof entity?.name === 'string' && entity.name ? entity.name : `${list.unnamed}[${index}]`

/** At most `count` names, then how many more there are. */
function listed(names: readonly string[], count = 16): string {
  const shown = names.slice(0, count).join(', ')
  return names.length > count ? `${shown} and ${names.length - count} more` : shown
}

/** A scene entity (or a prefab's child, or its root) and the name findings call it by. */
export interface Named {
  entity: LooseSceneEntity
  ref: string
}

/** One run of the nesting checks: the scope, and the list it reads (a scene's entities or a prefab's children). */
interface NestingRun extends NestingScope {
  readonly list: NestingList
}

/** Why the bone a child names cannot be found on its parent, or null when it can (or the parent's model is unknown). */
function boneProblem(bone: string, parent: Named, scope: NestingRun): string | null {
  if (scope.space !== '3d') return `bones belong to a 3D Model, and ${scope.list.spaceSaid}`
  const src = modelSrcOf([...scope.componentsOf(parent.entity)])
  if (src === undefined) return `"${parent.ref}" draws no glTF Model to have bones`
  const nodes = scope.context.modelNodes.get(src)
  if (!nodes || nodes.includes(gltfNodeName(bone))) return null
  return `"${src}" has no node of that name; its nodes are ${listed(nodes)}`
}

function validateBone({ entity, ref }: Named, parent: Named | null, scope: NestingRun): void {
  const { list } = scope
  const bone: unknown = entity.bone
  if (bone === undefined) return
  if (typeof bone !== 'string' || bone === '') {
    add(scope.context, 'error', 'unknown-bone', `${list.noun} "${ref}" names the bone ${JSON.stringify(bone)}; a bone is the name of a node of its parent's Model.`, scope.file, ref)
    return
  }
  if (entity.parent === undefined && !list.root) {
    add(scope.context, 'warning', 'bone-without-parent', `Entity "${ref}" names the bone "${bone}" but no parent; the bone is ignored.`, scope.file, ref)
    return
  }
  // A missing parent or a cycle has been reported already.
  if (!parent) return
  const problem = boneProblem(bone, parent, scope)
  if (problem !== null) {
    add(scope.context, 'error', 'unknown-bone', `${list.noun} "${ref}" hangs from the bone "${bone}": ${problem}. It hangs from its parent itself.`, scope.file, ref)
  }
}

/**
 * How a scene's entities nest (ADR 0050): a `parent` no entity is named
 * (`missing-parent`), a cycle of parents (`parent-cycle`), a parent name
 * several entities share (`ambiguous-parent`), a `bone` the parent's Model
 * does not have (`unknown-bone`) or that hangs from no parent
 * (`bone-without-parent`), and a 3D child whose Rigid Body its parent will
 * not carry (`parented-rigid-body`).
 */
export function validateSceneNesting(entities: readonly LooseSceneEntity[], scope: NestingScope): void {
  reportNesting(entities, sceneHierarchy(entities), { ...scope, list: SCENE_LIST(scope.space) })
}

/**
 * How a prefab's children nest under its root (ADR 0061), checked as a
 * scene's entities are, in the space of the prefab's archetype: a child names
 * a parent no child is named or hangs from itself (errors; it hangs from the
 * root), a parent name several children share, a bone the Model it hangs from
 * does not have (the root's, for a child that names no parent), and a 3D
 * child's Rigid Body. A child always has a parent, the root at least, so
 * `bone-without-parent` never applies.
 */
export function validatePrefabNesting(root: Named, children: readonly LooseSceneEntity[], scope: NestingScope): void {
  const list: NestingList = { noun: 'Child', unnamed: 'child', spaceSaid: `this prefab's archetype is ${scope.space}`, root }
  reportNesting(children, prefabChildHierarchy(children), { ...scope, list })
}

function reportNesting(entities: readonly LooseSceneEntity[], { parents, issues }: SceneHierarchy, scope: NestingRun): void {
  const { list } = scope
  for (const issue of issues) {
    add(scope.context, SEVERITY[issue.code], issue.code, issue.message, scope.file, refOf(entities[issue.index], issue.index, list))
  }
  /** An entry's parent, as a finding names it: the one it names, the prefab's root for a child that names none, or null when it cannot be followed. */
  const parentNamed = (index: number): Named | null => {
    const parentIndex = parents[index]
    const parent = parentIndex == null ? undefined : entities[parentIndex]
    if (parent && parentIndex != null) return { entity: parent, ref: refOf(parent, parentIndex, list) }
    return entities[index]?.parent === undefined ? list.root : null
  }
  entities.forEach((entity, index) => {
    const ref = refOf(entity, index, list)
    const parent = parentNamed(index)
    validateBone({ entity, ref }, parent, scope)
    // A prefab's child whose parent cannot be followed still hangs from the root.
    const hangs = parent !== null || list.root !== null
    if (hangs && scope.space === '3d' && scope.componentsOf(entity).some((component) => component.type === 'RigidBody')) {
      const message = `${list.noun} "${ref}" has a RigidBody and a parent: Rapier owns its pose, so its parent does not carry it.`
      add(scope.context, 'warning', 'parented-rigid-body', message, scope.file, ref)
    }
  })
}
