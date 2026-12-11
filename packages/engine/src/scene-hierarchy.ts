/** Why a scene entity's `parent` cannot be followed as written (ADR 0050). */
export type SceneHierarchyIssueCode = 'missing-parent' | 'ambiguous-parent' | 'parent-cycle'

export interface SceneHierarchyIssue {
  /** The entity's index in the scene's `entities`. */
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

const label = (entity: SceneNestingJson, index: number): string =>
  typeof entity.name === 'string' && entity.name !== '' ? entity.name : `entity[${index}]`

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
function namedParents(entities: readonly SceneNestingJson[], issues: SceneHierarchyIssue[]): (number | null)[] {
  const byName = indicesByName(entities)
  return entities.map((entity, index) => {
    const parent = entity.parent
    if (parent === undefined) return null
    const named = typeof parent === 'string' ? byName.get(parent) : undefined
    if (!named) {
      const message = `Entity "${label(entity, index)}" hangs from ${JSON.stringify(parent)}, which no entity of the scene is named; it spawns as a root.`
      issues.push({ index, code: 'missing-parent', message })
      return null
    }
    if (named.length > 1) {
      const message = `Entity "${label(entity, index)}" hangs from ${JSON.stringify(parent)}, a name ${named.length} entities share; it hangs from the first.`
      issues.push({ index, code: 'ambiguous-parent', message })
    }
    return named[0] ?? null
  })
}

/** Makes every entity on a cycle of parents a root, reporting each one. */
function breakCycles(entities: readonly SceneNestingJson[], parents: (number | null)[], issues: SceneHierarchyIssue[]): void {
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
        issues.push({ index, code: 'parent-cycle', message: `Entity "${label(entities[index] ?? {}, index)}" hangs from itself through ${names}; it spawns as a root.` })
        parents[index] = null
      }
    }
    for (const index of path) state[index] = 'done'
  })
}

/**
 * How a scene's entities nest (ADR 0050): each one's parent, found by the name
 * its `parent` gives — the first entity of that name — and what could not be
 * followed. An entity whose parent is missing, or that would hang from itself
 * through its parents, is a root. Issues come in entity order.
 */
export function sceneHierarchy(entities: readonly SceneNestingJson[]): SceneHierarchy {
  const issues: SceneHierarchyIssue[] = []
  const parents = namedParents(entities, issues)
  breakCycles(entities, parents, issues)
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
