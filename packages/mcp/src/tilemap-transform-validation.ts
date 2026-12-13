import { prefabChildHierarchy, prefabChildrenOf, sceneHierarchy, type PrefabChildJson, type PrefabJson, type SceneComponentJson } from '@waica/engine'
import { componentList } from './component-validation.js'
import type { LooseSceneEntity, ValidationFinding } from './validation-context.js'

// Issue #386, ADR 0064: a Tilemap ignores its entity's scale and rotation,
// its parents' included. It draws, collides, answers cell queries and blocks
// light on its grid, so a scale or a rotation written where it would reach a
// Tilemap changes nothing there, and `tilemap-transform-ignored` says so.

/** One entity of the chain a Tilemap hangs in: what a finding names it by and the transform its file declares. */
interface Link {
  readonly ref: string
  readonly scale?: unknown
  readonly rotation?: unknown
}

/** A well-formed transform triple; any other shape is already an `invalid-entity-transform` error. */
const isTriple = (value: unknown): value is readonly [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every((each) => typeof each === 'number' && Number.isFinite(each))

/** What of a link's transform a Tilemap ignores, as a finding says it (`scale [2, 2, 1]`), or null for none. */
function ignoredSaid({ scale, rotation }: Link): string | null {
  const said: string[] = []
  if (isTriple(scale) && scale.some((factor) => factor !== 1)) said.push(`scale [${scale.join(', ')}]`)
  if (isTriple(rotation) && rotation.some((angle) => angle % 360 !== 0)) said.push(`rotation [${rotation.join(', ')}]`)
  return said.length > 0 ? said.join(' and ') : null
}

/** What a Tilemap does instead, and what to write instead. */
const IGNORED =
  "the engine ignores a Tilemap's scale and rotation, its parents' included, and draws, collides, answers cell queries and blocks light on its grid, cellSize units a cell from its position. Set cellSize to resize its cells."

/**
 * The message for a Tilemap whose chain (its own entity first, then what it
 * hangs from, the nearest first) declares a scale or rotation, or null when
 * none does.
 */
function ignoredMessage(subject: string, [own, ...above]: readonly Link[]): string | null {
  const ownSaid = own ? ignoredSaid(own) : null
  const aboveSaid = above.flatMap((link) => {
    const said = ignoredSaid(link)
    return said ? [`"${link.ref}", which has ${said}`] : []
  })
  if (ownSaid === null && aboveSaid.length === 0) return null
  const parts = [ownSaid ? `has a Tilemap and ${ownSaid}` : 'has a Tilemap']
  if (aboveSaid.length > 0) parts.push(`hangs under ${aboveSaid.join(', and under ')}`)
  return `${subject} ${parts.join(', and ')}; ${IGNORED}`
}

const hasTilemap = (components: readonly SceneComponentJson[]): boolean => components.some((component) => component.type === 'Tilemap')

/** A flat list of entities that nest (a scene's, or a prefab's children), how they nest and what a finding calls each. */
interface NestedList {
  readonly entries: readonly Omit<Link, 'ref'>[]
  /** For each entry, the index of the one it hangs from, or null (ADR 0050). */
  readonly parents: readonly (number | null)[]
  readonly refOf: (index: number) => string
}

/** An entry and what it hangs from, the nearest first; a cycle the hierarchy broke ends it. */
function chainOf({ entries, parents, refOf }: NestedList, index: number): Link[] {
  const links: Link[] = []
  for (let at: number | null = index; at !== null && links.length <= entries.length; at = parents[at] ?? null) {
    const entry = entries[at]
    links.push({ ref: refOf(at), scale: entry?.scale, rotation: entry?.rotation })
  }
  return links
}

const finding = (message: string, file: string, ref: string): ValidationFinding => ({ severity: 'warning', code: 'tilemap-transform-ignored', message, file, ref })

/** A scene entity and its index in the file's `entities`, which names it when it has no name. */
export interface IndexedSceneEntity {
  readonly entity: LooseSceneEntity
  readonly index: number
}

/** What the scene check reads of a scene. */
export interface TilemapTransformScope {
  readonly file: string
  readonly prefabs: ReadonlyMap<string, PrefabJson>
  /** The components an entity ends up with, its prefab's included. */
  readonly componentsOf: (entity: LooseSceneEntity) => readonly SceneComponentJson[]
}

/**
 * A scene's Tilemaps that its entities' transforms would scale or turn: an
 * entity with a Tilemap (inline or from its prefab) whose own `scale` or
 * `rotation`, or that of an entity it hangs under, is not the identity, and
 * an instance whose prefab's children hold a Tilemap, under a transform of
 * the scene's. A child's own transform in its prefab is the prefab's finding.
 */
export function sceneTilemapTransformFindings(entries: readonly IndexedSceneEntity[], scope: TilemapTransformScope): ValidationFinding[] {
  const entities = entries.map(({ entity }) => entity)
  // Named by its index in the file, as every other finding on it is, not in this list of the objects alone.
  const refOf = (at: number): string => {
    const name = entries[at]?.entity.name
    return typeof name === 'string' && name ? name : `entity[${entries[at]?.index ?? at}]`
  }
  const list: NestedList = { entries: entities, parents: sceneHierarchy(entities).parents, refOf }
  return entities.flatMap((entity, index) => {
    const chain = chainOf(list, index)
    const ref = refOf(index)
    const own = hasTilemap(scope.componentsOf(entity)) ? ignoredMessage(`Entity "${ref}"`, chain) : null
    const prefab = typeof entity.prefab === 'string' ? scope.prefabs.get(entity.prefab) : undefined
    const children = prefabChildrenOf(prefab).filter((child) => hasTilemap(componentList(child.components)))
    const held = children.flatMap((child) => {
      const message = ignoredMessage(`Entity "${ref}"'s prefab child "${child.name}"`, [{ ref: child.name }, ...chain])
      return message ? [finding(message, scope.file, `${ref} › ${child.name}`)] : []
    })
    return [...(own ? [finding(own, scope.file, ref)] : []), ...held]
  })
}

/** A prefab's children with a Tilemap whose own transform, or that of a child they hang under, is not the identity (ADR 0061: the root has none in its file). */
export function prefabTilemapTransformFindings(children: readonly PrefabChildJson[], file: string, prefabRef: string): ValidationFinding[] {
  const refOf = (index: number): string => children[index]?.name ?? `child[${index}]`
  const list: NestedList = { entries: children, parents: prefabChildHierarchy(children).parents, refOf }
  return children.flatMap((child, index) => {
    if (!hasTilemap(componentList(child.components))) return []
    const message = ignoredMessage(`Child "${child.name}" of prefab "${prefabRef}"`, chainOf(list, index))
    return message ? [finding(message, file, child.name)] : []
  })
}
