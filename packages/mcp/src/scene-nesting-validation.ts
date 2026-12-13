import { boneMatches, gltfNodeName, gltfSceneNodes, sceneHierarchy, type GltfNode, type SceneComponentJson, type SceneHierarchyIssue, type SceneSpace } from '@waica/engine'
import { modelSrcOf } from './animator-validation.js'
import { add, type FindingSeverity, type LooseSceneEntity, type ValidationContext } from './validation-context.js'

/**
 * The node trees (bones among them) of the project's and the archetype's
 * model files: the scene three's loader shows of each glTF document, as
 * `projectModelDocuments` reads them once, by the same keys (ADR 0050, ADR
 * 0060). A file that could not be read is absent, so the bone check stays quiet.
 */
export function projectModelNodes(documents: ReadonlyMap<string, Record<string, unknown>>): ReadonlyMap<string, readonly GltfNode[]> {
  return new Map([...documents].map(([key, document]) => [key, gltfSceneNodes(document)]))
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

const nameOf = (node: GltfNode): string => node.name

/** The names of a tree's nodes in tree order, each once, as three keeps them. */
function nodeNames(roots: readonly GltfNode[]): string[] {
  const names = new Set<string>()
  const walk = (node: GltfNode): void => {
    if (node.name) names.add(gltfNodeName(node.name))
    node.children.forEach(walk)
  }
  roots.forEach(walk)
  return [...names]
}

/** The names of the nodes each node hangs under, the root's first. */
function namesAbove(roots: readonly GltfNode[]): Map<GltfNode, readonly string[]> {
  const above = new Map<GltfNode, readonly string[]>()
  const walk = (node: GltfNode, names: readonly string[]): void => {
    above.set(node, names)
    const next = node.name ? [...names, node.name] : names
    for (const child of node.children) walk(child, next)
  }
  for (const root of roots) walk(root, [])
  return above
}

/** A bone path that names `node` alone: a node above it (the topmost first) then its own name, else every name above it; null when none does. */
function pathTo(node: GltfNode, roots: readonly GltfNode[], above: ReadonlyMap<GltfNode, readonly string[]>): string | null {
  const names = above.get(node) ?? []
  const candidates = [...names.map((name) => `${name}/${node.name}`), [...names, node.name].join('/')]
  return candidates.find((path) => {
    const named = [...boneMatches(roots, path, nameOf)]
    return named.length === 1 && named[0] === node
  }) ?? null
}

/** How to name each of the nodes a bone names, as a sentence. */
function pathsHint(matches: readonly GltfNode[], roots: readonly GltfNode[]): string {
  const above = namesAbove(roots)
  const paths = matches.flatMap((node) => pathTo(node, roots, above) ?? [])
  if (paths.length === 0) return 'No path tells them apart: they hang from nodes of the same names.'
  if (paths.length === matches.length) return `A path names each one: ${listed(paths)}.`
  return `A path names some of them: ${listed(paths)}; no path tells the others apart.`
}

/** The model a bone names a node of: its file and tree (absent when the file could not be read), or why there is none. */
function boneModel(parent: Named, scope: NestingScope): { src: string; roots: readonly GltfNode[] | undefined } | string {
  if (scope.space !== '3d') return `bones belong to a 3D Model, and this scene is 2d`
  const src = modelSrcOf([...scope.componentsOf(parent.entity)])
  if (src === undefined) return `"${parent.ref}" draws no glTF Model to have bones`
  return { src, roots: scope.context.modelNodes.get(src) }
}

/** What is wrong with the node a bone names on its parent's Model. */
type BoneFinding = { code: 'unknown-bone'; problem: string } | { code: 'ambiguous-bone'; nodes: string }

/**
 * The node `bone` names on its parent's Model (ADR 0060): none is an
 * `unknown-bone`, several an `ambiguous-bone`; null when it names one, or
 * when the file could not be read.
 */
function boneNodeFinding(bone: string, parent: Named, scope: NestingScope): BoneFinding | null {
  const model = boneModel(parent, scope)
  if (typeof model === 'string') return { code: 'unknown-bone', problem: model }
  const { src, roots } = model
  if (!roots) return null
  const matches = [...boneMatches(roots, bone, nameOf)]
  if (matches.length === 0) {
    return { code: 'unknown-bone', problem: `"${src}" has no node ${bone.includes('/') ? 'at that path' : 'of that name'}; its nodes are ${listed(nodeNames(roots))}` }
  }
  if (matches.length === 1) return null
  return { code: 'ambiguous-bone', nodes: `names ${matches.length} nodes of "${src}"; it hangs from the first. ${pathsHint(matches, roots)}` }
}

function validateBone({ entity, ref }: Named, parent: Named | null, scope: NestingScope): void {
  const bone: unknown = entity.bone
  if (bone === undefined) return
  if (typeof bone !== 'string' || bone === '') {
    add(scope.context, 'error', 'unknown-bone', `Entity "${ref}" names the bone ${JSON.stringify(bone)}; a bone is the name of a node of its parent's Model, or a path of names separated by "/".`, scope.file, ref)
    return
  }
  if (entity.parent === undefined) {
    add(scope.context, 'warning', 'bone-without-parent', `Entity "${ref}" names the bone "${bone}" but no parent; the bone is ignored.`, scope.file, ref)
    return
  }
  // A missing parent or a cycle has been reported already.
  const finding = parent && boneNodeFinding(bone, parent, scope)
  if (finding?.code === 'unknown-bone') {
    add(scope.context, 'error', 'unknown-bone', `Entity "${ref}" hangs from the bone "${bone}": ${finding.problem}. It hangs from its parent itself.`, scope.file, ref)
  } else if (finding) {
    add(scope.context, 'warning', 'ambiguous-bone', `Entity "${ref}" hangs from the bone "${bone}", which ${finding.nodes}`, scope.file, ref)
  }
}

/**
 * How a scene's entities nest (ADR 0050): a `parent` no entity is named
 * (`missing-parent`), a cycle of parents (`parent-cycle`), a parent name
 * several entities share (`ambiguous-parent`), a `bone` the parent's Model
 * does not have (`unknown-bone`), that names several of its nodes
 * (`ambiguous-bone`) or that hangs from no parent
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
