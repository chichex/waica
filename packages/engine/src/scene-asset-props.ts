import { rememberAssetUri } from './assets/asset-names.js'
import { boneMapOf } from './assets/glb-document.js'
import type { ComponentClass } from './component.js'
import { Ragdoll } from './components/ragdoll.js'
import { RigidBody } from './components/rigid-body.js'
import type { SceneComponentJson, SceneRegistry } from './scene.js'

/**
 * Runs every string prop through the registry's asset resolver (if any),
 * recursing into arrays and plain objects — nested textures (e.g. an
 * AnimatedSprite's extraSheets) resolve like top-level ones. Safe because
 * resolvers return unknown strings unchanged. The bone map a `{ file, boneMap }`
 * entry names (issue #449) becomes its content; a name the registry does not
 * have stays, for the Animator to report.
 */
export function resolveProps(
  props: Record<string, unknown> | undefined,
  registry: SceneRegistry,
): Record<string, unknown> {
  if (!props) return {}
  const resolve = registry.resolveAsset ?? ((uri: string) => uri)
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return rememberAssetUri(resolve(value), value)
    if (Array.isArray(value)) return value.map(walk)
    if (value && typeof value === 'object' && value.constructor === Object) {
      const out: Record<string, unknown> = {}
      for (const [key, entry] of Object.entries(value)) out[key] = walk(entry)
      const boneMap = typeof out.file === 'string' ? boneMapOf(out.boneMap, registry.boneMaps) : undefined
      return boneMap ? { ...out, boneMap } : out
    }
    return value
  }
  return walk(props) as Record<string, unknown>
}

/** Each instance owns the list and its flat capsule descriptors, without resolving their names as assets. */
function copyRagdollProps(props: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(props.bones)) return { ...props }
  const bones = props.bones.map((bone: unknown) => bone && typeof bone === 'object' && !Array.isArray(bone) ? { ...bone } : bone)
  return { ...props, bones }
}

/** Joint targets, bone names and ragdoll presets are literal identifiers, not asset URLs. */
export function resolvedComponentProps(Class: ComponentClass, props: SceneComponentJson['props'], registry: SceneRegistry): Record<string, unknown> {
  if (props && (Class === Ragdoll || Class.prototype instanceof Ragdoll)) return copyRagdollProps(props)
  if (props && Object.hasOwn(props, 'hingeTarget') && (Class === RigidBody || Class.prototype instanceof RigidBody)) {
    const { hingeTarget, ...other } = props
    return { ...resolveProps(other, registry), hingeTarget }
  }
  return resolveProps(props, registry)
}
