import type * as THREE from 'three/webgpu'
import type { ComponentClass } from './component.js'
import { PointLight } from './components/point-light.js'
import { SpotLight } from './components/spot-light.js'
import { Sun } from './components/sun.js'
import type { ParamOverrides } from './game-options.js'
import { resolvePrefabChildren } from './prefab-children.js'
import type { ShadowLightKind } from './scene-shadows.js'
import { registryEntry, resolveEntityComponents, resolveProps, sceneProps, type SceneComponentJson, type SceneJson, type SceneRegistry } from './scene.js'
import { sunCoverageDepth } from './sun-shadow-camera.js'

/** The 3D lights the shadow policy drives. */
export type ShadowCaster = Sun | PointLight | SpotLight

const SHADOW_CASTERS = [Sun, PointLight, SpotLight] as const

export function isShadowCaster(component: unknown): component is ShadowCaster {
  return SHADOW_CASTERS.some((Class) => component instanceof Class)
}

function isShadowClass(Class: ComponentClass | undefined): Class is ComponentClass<ShadowCaster> {
  return Class !== undefined && SHADOW_CASTERS.some((Caster) => Class === Caster || Class.prototype instanceof Caster)
}

/** The profile column a light reads (scene-shadows.ts). */
export function shadowKind(light: ShadowCaster): ShadowLightKind {
  if (light instanceof Sun) return 'sun'
  return light instanceof PointLight ? 'point' : 'spot'
}

export function hasCoverage(light: ShadowCaster, camera: Pick<THREE.PerspectiveCamera, 'near' | 'far'> | null, maxDistance: number): boolean {
  return !(light instanceof Sun) || (camera !== null && sunCoverageDepth(camera, maxDistance) !== null)
}

/** Each component a scene spawns, with the name of the entity it spawns on: an entry's own, then its prefab's children's (ADR 0061). */
function* sceneComponents(scene: SceneJson, registry: SceneRegistry): Generator<{ name: string; json: SceneComponentJson }> {
  for (const entity of scene.entities) {
    for (const json of resolveEntityComponents(entity, registry.prefabs)) yield { name: entity.name, json }
    for (const child of resolvePrefabChildren(entity, registry.prefabs)) {
      for (const json of child.components ?? []) yield { name: child.name, json }
    }
  }
}

/** Detached lights compose normalized authored defaults/props/params without intermediate capacity checks. */
export function* sceneLights(scene: SceneJson, registry: SceneRegistry, params: ParamOverrides): Generator<ShadowCaster> {
  for (const { name, json } of sceneComponents(scene, registry)) {
    const Class = registryEntry(registry.components, json.type)
    if (!isShadowClass(Class)) continue
    let light: ShadowCaster
    try {
      light = new Class()
      Object.assign(light, sceneProps(resolveProps(json.props, registry), json.type, name), params[name]?.[Class.componentName])
    } catch {
      // Preserve spawnFromJson's isolation of throwing project-owned components.
      continue
    }
    yield light
  }
}
