// A prefab instance in the edit viewport is its whole group (issue #362,
// ADR 0061): the root a scene entry (or the Prefab Stage) names, and the
// children its prefab spawned under it. The scene file holds the instance, not
// its children, so a click on a child selects the instance, and the instance's
// selection box and framing take in its children.
import { prefabInstanceRoot, type Entity } from '@waica/engine'

/** What a click on `entity` selects: the instance whose prefab spawned it as a child, or the entity itself. */
export function selectableEntity(entity: Entity): Entity {
  return prefabInstanceRoot(entity) ?? entity
}

/**
 * `entity` and the live children its prefab spawned under it, each after what
 * it hangs from. It walks down from `entity` through its prefab's children
 * alone, so a selection box asks no more than its group of entities each frame.
 */
export function prefabGroup(entity: Entity): Entity[] {
  const group = [entity]
  for (let at = 0; at < group.length; at += 1) {
    for (const child of group[at]?.children ?? []) if (child.alive && prefabInstanceRoot(child) === entity) group.push(child)
  }
  return group
}
