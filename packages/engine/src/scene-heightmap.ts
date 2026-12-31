import { Collider } from './components/collider.js'
import { RigidBody } from './components/rigid-body.js'
import type { Entity } from './entity.js'
import { heightmapConflicts } from './heightmap-fields.js'
import { hasHeightmap } from './model-heightmap.js'
import type { SceneComponentJson } from './scene.js'

/** Keep the written asset references, and discard fields that draw a different surface. */
export function heightmapSceneProps(comp: SceneComponentJson, name: string): Record<string, unknown> | undefined {
  if (comp.type !== 'Model' || !comp.props || !Object.hasOwn(comp.props, 'heightmap')) return undefined
  const excluded = heightmapConflicts(comp.props)
  if (excluded.length > 0) console.warn(`[waica] "${name}": its Model heightmap ignores ${excluded.join(', ')}`)
  return Object.fromEntries(Object.entries(comp.props).filter(([key]) => !excluded.includes(key)))
}

/** A JSON ground owns its fixed surface unless the effective entity authors its own physics. */
export function attachHeightmapCollider(entity: Entity, components: SceneComponentJson[]): void {
  if (!entity.components.some(hasHeightmap)) return
  const explicit = components.some(({ type }) => type === 'Collider' || type === 'RigidBody')
  if (!explicit && !entity.has(Collider) && !entity.has(RigidBody)) entity.add(Collider, { shape: 'mesh' })
}
