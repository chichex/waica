import { gltfNodeName, gltfNodeNames, sceneHierarchy, type SceneComponentJson, type SceneHierarchyIssue, type SceneSpace } from '@waica/engine'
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

const refOf = (entity: LooseSceneEntity | undefined, index: number): string =>
  typeof entity?.name === 'string' && entity.name ? entity.name : `entity[${index}]`

/** At most `count` names, then how many more there are. */
function listed(names: readonly string[], count = 16): string {
  const shown = names.slice(0, count).join(', ')
  return names.length > count ? `${shown} and ${names.length - count} more` : shown
}

/** A scene entity and the name findings call it by. */
interface Named {
  entity: LooseSceneEntity
  ref: string
}

/** Why the bone a child names cannot be found on its parent, or null when it can (or the parent's model is unknown). */
function boneProblem(bone: string, parent: Named, scope: NestingScope): string | null {
  if (scope.space !== '3d') return `bones belong to a 3D Model, and this scene is 2d`
  const src = modelSrcOf([...scope.componentsOf(parent.entity)])
  if (src === undefined) return `"${parent.ref}" draws no glTF Model to have bones`
  const nodes = scope.context.modelNodes.get(src)
  if (!nodes || nodes.includes(gltfNodeName(bone))) return null
  return `"${src}" has no node of that name; its nodes are ${listed(nodes)}`
}

function validateBone({ entity, ref }: Named, parent: Named | null, scope: NestingScope): void {
  const bone: unknown = entity.bone
  if (bone === undefined) return
  if (typeof bone !== 'string' || bone === '') {
    add(scope.context, 'error', 'unknown-bone', `Entity "${ref}" names the bone ${JSON.stringify(bone)}; a bone is the name of a node of its parent's Model.`, scope.file, ref)
    return
  }
  if (entity.parent === undefined) {
    add(scope.context, 'warning', 'bone-without-parent', `Entity "${ref}" names the bone "${bone}" but no parent; the bone is ignored.`, scope.file, ref)
    return
  }
  // A missing parent or a cycle has been reported already.
  if (!parent) return
  const problem = boneProblem(bone, parent, scope)
  if (problem !== null) {
    add(scope.context, 'error', 'unknown-bone', `Entity "${ref}" hangs from the bone "${bone}": ${problem}. It hangs from its parent itself.`, scope.file, ref)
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
  const { parents, issues } = sceneHierarchy(entities)
  for (const issue of issues) {
    add(scope.context, SEVERITY[issue.code], issue.code, issue.message, scope.file, refOf(entities[issue.index], issue.index))
  }
  entities.forEach((entity, index) => {
    const parentIndex = parents[index]
    const parent = parentIndex == null ? undefined : entities[parentIndex]
    validateBone({ entity, ref: refOf(entity, index) }, parent && parentIndex != null ? { entity: parent, ref: refOf(parent, parentIndex) } : null, scope)
    if (parent && scope.space === '3d' && scope.componentsOf(entity).some((component) => component.type === 'RigidBody')) {
      const ref = refOf(entity, index)
      const message = `Entity "${ref}" has a RigidBody and a parent: Rapier owns its pose, so its parent does not carry it.`
      add(scope.context, 'warning', 'parented-rigid-body', message, scope.file, ref)
    }
  })
}
