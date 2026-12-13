/** Why a scene entity's `parent`, or a prefab child's (ADR 0061), cannot be followed as written (ADR 0050). */
export type SceneHierarchyIssueCode = 'missing-parent' | 'ambiguous-parent' | 'parent-cycle'

export interface SceneHierarchyIssue {
  /** The entity's index in the scene's `entities` (or the child's in the prefab's `children`). */
  index: number
  code: SceneHierarchyIssueCode
  message: string
}

/** What a scene entity's nesting needs: its name and the name its `parent` gives. Loose, so a validator can pass unchecked JSON. */
export interface SceneNestingJson {
  name?: unknown
  parent?: unknown
}

export interface SceneHierarchy {
  /** For each entity, the index of the one it hangs from, or null for a root. */
  parents: (number | null)[]
  issues: SceneHierarchyIssue[]
}

/** How a list's issues name what they are about: the scene's entities, or a prefab's children (ADR 0061). */
interface HierarchyWords {
  /** What one entry is called: `Entity` or `Child`. */
  readonly noun: string
  /** What an entry without a name is called, by its index: `entity[2]`. */
  readonly unnamed: string
  /** Where a parent's name is looked for: `of the scene`. */
  readonly within: string
  /** Who else shares a name: `entities`. */
  readonly plural: string
  /** What happens to an entry whose parent cannot be followed: `it spawns as a root`. */
  readonly fallback: string
}

const SCENE_WORDS: HierarchyWords = { noun: 'Entity', unnamed: 'entity', within: 'no entity of the scene', plural: 'entities', fallback: 'it spawns as a root' }
const PREFAB_WORDS: HierarchyWords = { noun: 'Child', unnamed: 'child', within: 'no child of the prefab', plural: 'children', fallback: "it hangs from the prefab's root" }

const labelOf = (words: HierarchyWords) => (entity: SceneNestingJson, index: number): string =>
  typeof entity.name === 'string' && entity.name !== '' ? entity.name : `${words.unnamed}[${index}]`

/** Each name's indices, in scene order. */
function indicesByName(entities: readonly SceneNestingJson[]): Map<string, number[]> {
  const byName = new Map<string, number[]>()
  entities.forEach((entity, index) => {
    if (typeof entity.name !== 'string') return
    const indices = byName.get(entity.name)
    if (indices) indices.push(index)
    else byName.set(entity.name, [index])
  })
  return byName
}

/** The index each `parent` names (the first entity of that name), with a missing name or a shared one reported. */
function namedParents(entities: readonly SceneNestingJson[], issues: SceneHierarchyIssue[], words: HierarchyWords): (number | null)[] {
  const byName = indicesByName(entities)
  const label = labelOf(words)
  return entities.map((entity, index) => {
    const parent = entity.parent
    if (parent === undefined) return null
    const named = typeof parent === 'string' ? byName.get(parent) : undefined
    const hangs = `${words.noun} "${label(entity, index)}" hangs from ${JSON.stringify(parent)}`
    if (!named) {
      issues.push({ index, code: 'missing-parent', message: `${hangs}, which ${words.within} is named; ${words.fallback}.` })
      return null
    }
    if (named.length > 1) {
      issues.push({ index, code: 'ambiguous-parent', message: `${hangs}, a name ${named.length} ${words.plural} share; it hangs from the first.` })
    }
    return named[0] ?? null
  })
}

/** Makes every entity on a cycle of parents a root, and reports each one. */
function breakCycles(entities: readonly SceneNestingJson[], parents: (number | null)[], words: HierarchyWords): SceneHierarchyIssue[] {
  const label = labelOf(words)
  const issues: SceneHierarchyIssue[] = []
  const state: ('new' | 'walking' | 'done')[] = parents.map(() => 'new')
  parents.forEach((_, start) => {
    const path: number[] = []
    let at: number | null = start
    while (at !== null && state[at] === 'new') {
      state[at] = 'walking'
      path.push(at)
      at = parents[at] ?? null
    }
    if (at !== null && state[at] === 'walking') {
      const cycle = path.slice(path.indexOf(at))
      const names = [...cycle, at].map((index) => label(entities[index] ?? {}, index)).join(' → ')
      for (const index of cycle) {
        issues.push({ index, code: 'parent-cycle', message: `${words.noun} "${label(entities[index] ?? {}, index)}" hangs from itself through ${names}; ${words.fallback}.` })
        parents[index] = null
      }
    }
    for (const index of path) state[index] = 'done'
  })
  return issues
}

/**
 * How a scene's entities nest (ADR 0050): each one's parent, found by the name
 * its `parent` gives — the first entity of that name — and what could not be
 * followed. An entity whose parent is missing, or that would hang from itself
 * through its parents, is a root. Issues come in entity order.
 */
export function sceneHierarchy(entities: readonly SceneNestingJson[]): SceneHierarchy {
  return hierarchyOf(entities, SCENE_WORDS)
}

/**
 * How a prefab's children nest (ADR 0061), read as a scene's entities are:
 * each one's parent among the children, by name, or null when it hangs from
 * the prefab's root — a child that names no parent, one whose parent no child
 * is named, or one that would hang from itself through its parents.
 */
export function prefabChildHierarchy(children: readonly SceneNestingJson[]): SceneHierarchy {
  return hierarchyOf(children, PREFAB_WORDS)
}

function hierarchyOf(entities: readonly SceneNestingJson[], words: HierarchyWords): SceneHierarchy {
  const issues: SceneHierarchyIssue[] = []
  const parents = namedParents(entities, issues, words)
  issues.push(...breakCycles(entities, parents, words))
  issues.sort((a, b) => a.index - b.index)
  return { parents, issues }
}

/**
 * The order a scene spawns its entities in: its own, except that a parent
 * listed after its child spawns first, so every child is attached before its
 * components are added. `parents` must be acyclic, as `sceneHierarchy` leaves it.
 */
export function sceneSpawnOrder(parents: readonly (number | null)[]): number[] {
  const order: number[] = []
  const spawned = parents.map(() => false)
  parents.forEach((_, start) => {
    const chain: number[] = []
    for (let at: number | null = start; at !== null && !spawned[at]; at = parents[at] ?? null) {
      spawned[at] = true
      chain.push(at)
    }
    order.push(...chain.reverse())
  })
  return order
}
