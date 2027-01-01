import { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import { prefabInstanceRoot } from '../prefab-children.js'
import { hingeConfig, resolveHingeTarget } from './hinge-params.js'

export function jointEntry(entity: Entity) {
  return { entity, name: entity.name, scope: prefabInstanceRoot(entity) ?? entity, rigid: entity.get(RigidBody) }
}

export type JointEntry = ReturnType<typeof jointEntry>

function namedSupport(entry: JointEntry, entries: readonly JointEntry[]): Entity | undefined {
  if (!entry.rigid || entry.rigid.hingeEnabled !== true) return undefined
  const config = hingeConfig(entry.rigid)
  if (config.kind !== 'ball' && config.kind !== 'hinge') return undefined
  if (config.params.target === undefined) return undefined
  const match = resolveHingeTarget(entry, config.params.target, entries)
  return match.kind === 'target' ? match.entry.entity : undefined
}

function neighboursOf(entries: readonly JointEntry[]): Map<Entity, Entity[]> {
  const links = new Map<Entity, Entity[]>()
  for (const entry of entries) {
    if (entry.rigid?.hingeEnabled === true) links.set(entry.entity, [])
  }
  for (const entry of entries) {
    const support = namedSupport(entry, entries)
    if (!support) continue
    const neighbours = links.get(support)
    if (!neighbours) continue
    neighbours.push(entry.entity)
    links.get(entry.entity)?.push(support)
  }
  return links
}

/** Follow authored links in either direction, even through bodies still waiting for their Models. */
export function branchesWithBalls(entries: readonly JointEntry[]): ReadonlySet<Entity> {
  const queue = entries.filter(({ rigid }) => rigid?.hingeEnabled === true && rigid.hingeType === 'ball').map(({ entity }) => entity)
  const branch = new Set(queue)
  if (queue.length === 0) return branch
  const links = neighboursOf(entries)
  for (const entity of queue) {
    for (const next of links.get(entity) ?? []) {
      if (branch.has(next)) continue
      branch.add(next)
      queue.push(next)
    }
  }
  return branch
}
