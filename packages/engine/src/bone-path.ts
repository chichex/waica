import { gltfNodeName } from './assets/glb-document.js'

/** A node a bone path walks: three's scene graph at run time, a glTF document's tree in `validate_project`. */
export interface BoneTreeNode<T> {
  readonly children: readonly T[]
}

/** The names a bone path is made of, as three keeps them (`gltfNodeName`): split at `/`, empty ones dropped. */
export function bonePathSegments(bone: string): string[] {
  return bone.split('/').filter((segment) => segment !== '').map(gltfNodeName)
}

interface Visit<T> {
  readonly node: T
  /** How many of the path's leading names the node's ancestors matched, in order. */
  readonly matched: number
}

/**
 * Every node `bone` names under `roots` (ADR 0060), in tree order: a node
 * before its children, children in order. A bone is a node name, or a path of
 * them separated by `/`: its last name is the node's own, and each name before
 * it is a node it hangs under, at any depth, in order, so `Squire/hand.r` is a
 * `hand.r` somewhere under a `Squire`. `nameOf` gives a node's name as its
 * glTF file does; names compare as three keeps them, so `handslot.r` and
 * `handslotr` name one node. Ancestors match greedily, the earliest first,
 * which finds every node a path names.
 */
export function* boneMatches<T extends BoneTreeNode<T>>(roots: readonly T[], bone: string, nameOf: (node: T) => string): Generator<T, void, undefined> {
  const segments = bonePathSegments(bone)
  const last = segments.length - 1
  if (last < 0) return
  const pending: Visit<T>[] = [...roots].reverse().map((node) => ({ node, matched: 0 }))
  for (let visit = pending.pop(); visit; visit = pending.pop()) {
    const name = gltfNodeName(nameOf(visit.node))
    if (visit.matched === last && name === segments[last]) yield visit.node
    const matched = visit.matched < last && name === segments[visit.matched] ? visit.matched + 1 : visit.matched
    const { children } = visit.node
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index]
      if (child !== undefined) pending.push({ node: child, matched })
    }
  }
}

/** The node a child hanging from `bone` follows: the first `boneMatches` gives, or null for none. */
export function firstBoneMatch<T extends BoneTreeNode<T>>(roots: readonly T[], bone: string, nameOf: (node: T) => string): T | null {
  return boneMatches(roots, bone, nameOf).next().value ?? null
}
