// A prefab that holds child entities (issue #362, ADR 0061): its root is the
// entity a scene entry or `game.spawnPrefab` names, and its `children` are a
// flat list like a scene's entities, each one hanging from another child by
// name, or from the root when it names none. An instance reaches a child's
// props through its `childOverrides`, keyed by the child's name.
import type { Entity } from './entity.js'
import type { TransformJson } from './entity-transform.js'
import type { PrefabJson, SceneComponentJson, SceneEntityJson } from './scene.js'

/**
 * An entity a prefab holds under its root (ADR 0061). Its `position`,
 * `rotation` and `scale` are local to what it hangs from: the child its
 * `parent` names, or the prefab's root when it names none.
 */
export interface PrefabChildJson extends TransformJson {
  /** Its name, unique among the prefab's children: what `parent` and an instance's `childOverrides` name it by, and what it spawns as. */
  name: string
  /** The name of the child of the same prefab it hangs from; absent, it hangs from the prefab's root. */
  parent?: string
  /** A bone of the Model of what it hangs from (3D prefabs). */
  bone?: string
  components?: SceneComponentJson[]
}

/** An instance's overrides of its prefab's children: child name → component type → prop name → value. */
export type ChildOverridesJson = Record<string, Record<string, Record<string, unknown>>>

/** What resolving a prefab's children reads of an instance: its prefab and its child overrides. */
export type PrefabInstanceJson = Pick<SceneEntityJson, 'prefab' | 'childOverrides'>

const ownEntry = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
  record && typeof record === 'object' && Object.hasOwn(record, key) ? record[key] : undefined

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Whether an entry of `children` is one the engine spawns: an object with a
 * name of its own. The rest of it is read as a scene's entity is: a parent no
 * child is named, or a bone that is no string, warns and is ignored.
 */
const isNamedChild = (value: unknown): value is Pick<PrefabChildJson, 'name'> => isRecord(value) && typeof value.name === 'string' && value.name !== ''

/** Whether an entry of a child's `components` is one the engine can add: an object naming its type. */
const isComponentEntry = (value: unknown): value is { type: string; props?: unknown } => isRecord(value) && typeof value.type === 'string'

/**
 * The children a prefab holds, as its file lists them: the entries with a
 * name (validate_project reports the others), none when it holds none.
 */
export function prefabChildrenOf(prefab: Pick<PrefabJson, 'children'> | undefined): PrefabChildJson[] {
  const children: unknown = prefab?.children
  return Array.isArray(children) ? children.filter(isNamedChild) : []
}

/** A child's components with `overrides` on top, as fresh objects. */
function overriddenComponents(child: PrefabChildJson, overrides: Record<string, Record<string, unknown>> | undefined): SceneComponentJson[] {
  // A `components` that is no list holds none, and an entry that names no type is skipped, as validate_project's checks skip it.
  const components: unknown[] = Array.isArray(child.components) ? child.components : []
  return components.filter(isComponentEntry).map((component) => ({
    type: component.type,
    props: { ...(isRecord(component.props) ? component.props : {}), ...ownEntry(overrides, component.type) },
  }))
}

/**
 * The children an instance of its prefab spawns (ADR 0061), in the prefab's
 * order: each one's components with the instance's `childOverrides` for it on
 * top. A name several children share takes its overrides on the first, as a
 * `parent` reaches the first. No prefab, an unknown one or a prefab without
 * children gives none. Pure: the inputs are never mutated.
 */
export function resolvePrefabChildren(instance: PrefabInstanceJson, prefabs?: Record<string, PrefabJson>): PrefabChildJson[] {
  const prefab = instance.prefab ? ownEntry(prefabs, instance.prefab) : undefined
  const children = prefabChildrenOf(prefab)
  if (children.length === 0) return children
  const reached = new Set<string>()
  return children.map((child) => {
    const first = !reached.has(child.name)
    reached.add(child.name)
    return { ...child, components: overriddenComponents(child, first ? ownEntry(instance.childOverrides, child.name) : undefined) }
  })
}

/** Each live prefab child's instance root, set as the engine spawns it. */
const instanceRoots = new WeakMap<Entity, Entity>()

/** Records that `child` was spawned as one of the children of the prefab instance `root`. */
export function markPrefabChild(child: Entity, root: Entity): void {
  instanceRoots.set(child, root)
}

/**
 * The root of the prefab instance that spawned `entity` as one of its
 * children (ADR 0061), or null for an entity no prefab spawned as a child: a
 * scene's entity, a prefab's root or one spawned in code. Attaching or
 * detaching it later does not change it. The editor selects a prefab child's
 * instance through it, since the scene file holds the instance, not the child.
 */
export function prefabInstanceRoot(entity: Entity): Entity | null {
  return instanceRoots.get(entity) ?? null
}
