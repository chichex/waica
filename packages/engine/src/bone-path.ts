import { gltfNodeName } from './assets/glb-document.js'

/** A node a bone path walks: three's scene graph at run time, a glTF document's tree in `validate_project`. */
export interface BoneTreeNode<T> {
  readonly children: readonly T[]
}

/**
 * A bone path read once (ADR 0060): its names as three keeps them, and how
 * the tree it walks names a node the same way (`''` for a node with no name,
 * which no name of a path ever is).
 */
export interface BoneQuery<T> {
  readonly segments: readonly string[]
  readonly keptName: (node: T) => string
}

/**
 * The names a bone path is made of, as three keeps them (`gltfNodeName`):
 * split at `/`, and each one three keeps as nothing (`''`, `.`, `[]`) dropped,
 * so no name of a path stands for a node with no name.
 */
export function bonePathSegments(bone: string): string[] {
  return bone.split('/').map(gltfNodeName).filter((segment) => segment !== '')
}

/** Whether `node` is one the path names, its ancestors having matched `matched` of the path's names. */
function isNamed<T>(query: BoneQuery<T>, node: T, matched: number): boolean {
  const last = query.segments.length - 1
  return matched === last && query.keptName(node) === query.segments[last]
}

/** How many of the path's names the nodes under `node` have matched above them: the greedy match, the earliest ancestor first. */
function matchedUnder<T>(query: BoneQuery<T>, node: T, matched: number): number {
  return matched < query.segments.length - 1 && query.keptName(node) === query.segments[matched] ? matched + 1 : matched
}

/**
 * The first node `query` names under `nodes`, in tree order, or null: what a
 * child follows. Recursive with an early return, so it allocates nothing,
 * since the engine looks again on every placement until a Model has loaded.
 */
export function firstBoneMatch<T extends BoneTreeNode<T>>(nodes: readonly T[], query: BoneQuery<T>, matched = 0): T | null {
  if (query.segments.length === 0) return null
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]
    if (node === undefined) continue
    if (isNamed(query, node, matched)) return node
    const found = firstBoneMatch(node.children, query, matchedUnder(query, node, matched))
    if (found) return found
  }
  return null
}

function* matchesUnder<T extends BoneTreeNode<T>>(nodes: readonly T[], query: BoneQuery<T>, matched: number): Generator<T, void, undefined> {
  for (const node of nodes) {
    if (isNamed(query, node, matched)) yield node
    yield* matchesUnder(node.children, query, matchedUnder(query, node, matched))
  }
}

/**
 * Every node `bone` names under `roots` (ADR 0060), in tree order: a node
 * before its children, children in order. A bone is a node name, or a path of
 * them separated by `/`: its last name is the node's own, and each name before
 * it is a node it hangs under, at any depth, in order, so `Squire/hand.r` is a
 * `hand.r` somewhere under a `Squire`. `nameOf` gives a node's name as its
 * glTF file does; names compare as three keeps them, so `handslot.r` and
 * `handslotr` name one node. Ancestors match greedily, the earliest first,
 * which finds every node a path names. The first it gives is the one
 * `firstBoneMatch` finds.
 */
export function* boneMatches<T extends BoneTreeNode<T>>(roots: readonly T[], bone: string, nameOf: (node: T) => string): Generator<T, void, undefined> {
  const segments = bonePathSegments(bone)
  if (segments.length === 0) return
  yield* matchesUnder(roots, { segments, keptName: (node) => gltfNodeName(nameOf(node)) }, 0)
}
