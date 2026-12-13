import { boneMatches, gltfNodeName, gltfSceneNodes, prefabChildHierarchy, sceneHierarchy, type GltfNode, type SceneComponentJson, type SceneHierarchy, type SceneHierarchyIssue, type SceneSpace } from '@waica/engine'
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
function boneModel(parent: Named, scope: NestingRun): { src: string; roots: readonly GltfNode[] | undefined } | string {
  if (scope.space !== '3d') return `bones belong to a 3D Model, and ${scope.list.spaceSaid}`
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
function boneNodeFinding(bone: string, parent: Named, scope: NestingRun): BoneFinding | null {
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

function validateBone({ entity, ref }: Named, parent: Named | null, scope: NestingRun): void {
  const { list } = scope
  const bone: unknown = entity.bone
  if (bone === undefined) return
  if (typeof bone !== 'string' || bone === '') {
    add(scope.context, 'error', 'unknown-bone', `${list.noun} "${ref}" names the bone ${JSON.stringify(bone)}; a bone is the name of a node of its parent's Model, or a path of names separated by "/".`, scope.file, ref)
    return
  }
  if (entity.parent === undefined && !list.root) {
    add(scope.context, 'warning', 'bone-without-parent', `Entity "${ref}" names the bone "${bone}" but no parent; the bone is ignored.`, scope.file, ref)
    return
  }
  // A missing parent or a cycle has been reported already.
  const finding = parent && boneNodeFinding(bone, parent, scope)
  if (finding?.code === 'unknown-bone') {
    add(scope.context, 'error', 'unknown-bone', `${list.noun} "${ref}" hangs from the bone "${bone}": ${finding.problem}. It hangs from its parent itself.`, scope.file, ref)
  } else if (finding) {
    add(scope.context, 'warning', 'ambiguous-bone', `${list.noun} "${ref}" hangs from the bone "${bone}", which ${finding.nodes}`, scope.file, ref)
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
