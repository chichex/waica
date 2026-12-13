// A prefab instance in the edit viewport is its whole group (issue #362,
// ADR 0061): the root a scene entry (or the Prefab Stage) names, and the
// children its prefab spawned under it. The scene file holds the instance, not
// its children, so a click on a child selects the instance, and the instance's
// selection box and framing take in its children.
import { prefabInstanceRoot, type Entity, type Game } from '@waica/engine'

/** What a click on `entity` selects: the instance whose prefab spawned it as a child, or the entity itself. */
export function selectableEntity(entity: Entity): Entity {
  return prefabInstanceRoot(entity) ?? entity
}

/** `entity` and the live children its prefab spawned under it, in spawn order. */
export function prefabGroup(game: Game, entity: Entity): Entity[] {
  return [entity, ...game.entities.filter((each) => each.alive && prefabInstanceRoot(each) === entity)]
}
