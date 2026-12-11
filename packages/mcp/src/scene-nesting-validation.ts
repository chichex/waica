import path from 'node:path'
import { gltfNodeName, gltfNodeNames, sceneHierarchy, type SceneComponentJson, type SceneHierarchyIssue, type SceneSpace } from '@waica/engine'
import { modelSrcOf, type ArchetypeModels } from './animator-validation.js'
import { readModelDocument } from './glb-document.js'
import { add, type FindingSeverity, type LooseSceneEntity, type ValidationContext } from './validation-context.js'

/**
 * The node names (bones among them) of the given model files under the
 * project's src/art/, by their `src/art/<path>` path, and of the archetype's
 * own models, by their `waica:` uri, as three's loader keeps them (ADR 0050).
 * A file that cannot be read is absent, so the bone check stays quiet.
 */
export async function projectModelNodes(
  projectPath: string,
  modelFiles: readonly string[],
  archetypeModels: ArchetypeModels,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const nodes = new Map<string, readonly string[]>()
  const read = async (key: string, file: string): Promise<void> => {
    const document = await readModelDocument(file)
    if (document) nodes.set(key, gltfNodeNames(document))
  }
  for (const file of modelFiles) await read(`src/art/${file}`, path.join(projectPath, 'src/art', file))
  for (const art of archetypeModels.art.filter((entry) => entry.kind === 'model')) {
    await read(art.uri, path.join(archetypeModels.root, 'assets', art.file))
  }
  return nodes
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

/** Why the bone a child names cannot be found on its parent, or null when it can (or the parent's model is unknown). */
function boneProblem(bone: string, parent: LooseSceneEntity, parentRef: string, scope: NestingScope): string | null {
  if (scope.space !== '3d') return `bones belong to a 3D Model, and this scene is 2d`
  const src = modelSrcOf([...scope.componentsOf(parent)])
  if (src === undefined) return `"${parentRef}" draws no glTF Model to have bones`
  const nodes = scope.context.modelNodes.get(src)
  if (!nodes || nodes.includes(gltfNodeName(bone))) return null
  return `"${src}" has no node of that name; its nodes are ${listed(nodes)}`
}

function validateBone(entity: LooseSceneEntity, index: number, parent: { entity: LooseSceneEntity; index: number } | null, scope: NestingScope): void {
  const bone: unknown = entity.bone
  if (bone === undefined) return
  const ref = refOf(entity, index)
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
  const problem = boneProblem(bone, parent.entity, refOf(parent.entity, parent.index), scope)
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
    validateBone(entity, index, parent && parentIndex != null ? { entity: parent, index: parentIndex } : null, scope)
    if (parent && scope.space === '3d' && scope.componentsOf(entity).some((component) => component.type === 'RigidBody')) {
      const ref = refOf(entity, index)
      const message = `Entity "${ref}" has a RigidBody and a parent: Rapier owns its pose, so its parent does not carry it.`
      add(scope.context, 'warning', 'parented-rigid-body', message, scope.file, ref)
    }
  })
}
