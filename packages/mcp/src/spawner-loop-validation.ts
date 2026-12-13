import { prefabChildrenOf, type PrefabJson } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { componentList } from './component-validation.js'
import type { ValidationFinding } from './validation-context.js'

/** A prefab file as validate_project read it: its JSON, its path and its ref. */
export interface SpawnerPrefab {
  readonly prefab: PrefabJson
  readonly relative: string
  readonly ref: string
}

/** A prefab's components and its children's (ADR 0061): an instance spawns them all. */
const spawnedComponents = (prefab: PrefabJson) => [...componentList(prefab.components), ...prefabChildrenOf(prefab).flatMap((child) => componentList(child.components))]

/** The prefabs each prefab's Spawners spawn (its children's too), among the ones the Project has, by ref. */
function spawnEdges(prefabs: readonly SpawnerPrefab[]): Map<string, string[]> {
  const known = new Set(prefabs.map(({ ref }) => ref))
  return new Map(
    prefabs.map(({ prefab, ref }) => [
      ref,
      spawnedComponents(prefab).flatMap((component) => {
        const target = component.type === 'Spawner' ? objectRecord(component.props).prefab : undefined
        return typeof target === 'string' && known.has(target) ? [target] : []
      }),
    ]),
  )
}

/** A loop as written from its first ref in sort order, so each loop has one spelling. */
function fromFirst(loop: readonly string[]): string[] {
  const first = loop.indexOf([...loop].sort()[0] ?? '')
  return [...loop.slice(first), ...loop.slice(0, first)]
}

/**
 * The loops of the spawn graph, each once: a depth-first walk in ref order
 * meets one on every edge back to a prefab still on its path. Every loop
 * of a graph where each prefab spawns one prefab is found; where a prefab
 * holds several Spawners (already `duplicate-component`), each one found
 * is real.
 */
function spawnLoops(edges: ReadonlyMap<string, readonly string[]>): string[][] {
  const state = new Map<string, 'open' | 'done'>()
  const path: string[] = []
  const loops = new Map<string, string[]>()
  const visit = (ref: string): void => {
    state.set(ref, 'open')
    path.push(ref)
    for (const next of edges.get(ref) ?? []) {
      if (state.get(next) === 'open') {
        const loop = fromFirst(path.slice(path.indexOf(next)))
        loops.set(loop.join('\0'), loop)
      } else if (!state.has(next)) visit(next)
    }
    path.pop()
    state.set(ref, 'done')
  }
  for (const ref of [...edges.keys()].sort()) if (!state.has(ref)) visit(ref)
  return [...loops.values()]
}

function loopMessage(loop: readonly string[]): string {
  const [first = ''] = loop
  if (loop.length === 1) {
    return `Spawner of "${first}" spawns "${first}", its own prefab: its spawns would spawn more without end, so their Spawners spawn nothing. Spawn another prefab, or take the Spawner off "${first}".`
  }
  return `Spawners loop through prefabs ${[...loop, first].map((ref) => `"${ref}"`).join(' → ')}: they would spawn without end, so at run time the loop is cut where it comes round and that spawn spawns nothing. Make one of them spawn a prefab outside the loop, or take its Spawner off.`
}

/**
 * `spawner-loop` (issue #347): a prefab whose Spawner spawns itself, or
 * prefabs whose Spawners spawn one another round to the first. The runtime
 * cuts such a line once it comes round (a Spawner never spawns a prefab up
 * its line) and warns then; this says so before Play, once per loop, at the
 * file of its first prefab in ref order. Read from the prefabs alone: a
 * scene entity's Spawner, or its override, only starts a line, and a loop
 * lives in the prefabs that line goes through.
 */
export function spawnerLoopFindings(prefabs: readonly SpawnerPrefab[]): ValidationFinding[] {
  const files = new Map(prefabs.map(({ ref, relative }) => [ref, relative]))
  return spawnLoops(spawnEdges(prefabs)).map((loop) => {
    const [first = ''] = loop
    return { severity: 'warning', code: 'spawner-loop', message: loopMessage(loop), file: files.get(first) ?? '', ref: `${first}:Spawner.prefab` }
  })
}
