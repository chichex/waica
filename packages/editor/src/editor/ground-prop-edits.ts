import type { PrefabJson, SceneComponentJson, SceneEntityJson, SceneJson } from '@waica/engine'
import * as ops from '../scene/ops'
import type { ComponentPropPatch } from './inspector/inspector-props'

export function isGroundModel(component: SceneComponentJson): boolean {
  return component.type === 'Model' && Object.hasOwn(component.props ?? {}, 'heightmap')
}

const MATERIAL_PROPS = new Set(['color', 'texture', 'texturePeriod', 'groundMaterials'])
const GEOMETRY_PROPS = new Set(['heightmap', 'width', 'length', 'maxHeight'])

export function isGroundMaterialKey(component: SceneComponentJson, key: string): boolean {
  return MATERIAL_PROPS.has(key) && isGroundModel(component)
}

export function sceneGroundOverrideKeys(entity: SceneEntityJson, prefabs: Record<string, PrefabJson>): string[] {
  const keys = Object.keys(entity.overrides?.Model ?? {}).filter((key) => MATERIAL_PROPS.has(key))
  return keys.length && ops.resolveComponents(entity, prefabs).some(isGroundModel) ? keys : []
}

type GroundPropTarget = ComponentPropPatch & { entity: string }

export function isStructuralGroundEdit(scene: SceneJson, { entity, componentType, key }: Omit<GroundPropTarget, 'value'>, prefabs: Record<string, PrefabJson>): boolean {
  if (scene.render?.space !== '3d' || componentType !== 'Model' || (!MATERIAL_PROPS.has(key) && !GEOMETRY_PROPS.has(key))) return false
  const target = ops.findEntity(scene, entity)
  return target !== undefined && ops.resolveComponents(target, prefabs).some(isGroundModel)
}

/** Set a ground prop as one edit, dropping the old material alternative when switching. */
export function setGroundProp(scene: SceneJson, { entity, key, value }: GroundPropTarget, prefabs: Record<string, PrefabJson>): SceneJson {
  const target = ops.findEntity(scene, entity)
  if (!target) return scene
  const alternate = replacedAlternative(key, value)
  if (ops.prefabOwns(target, 'Model', prefabs)) {
    const next = alternate ? ops.clearComponentOverride(scene, entity, 'Model', alternate) : scene
    if (key === 'groundMaterials' && value === undefined) return dropInheritedLayers(next, target, prefabs)
    return ops.setComponentProp(next, entity, 'Model', key, value, prefabs)
  }
  const current = target.components?.find(({ type }) => type === 'Model')?.props
  return ops.setComponentProps(scene, entity, 'Model', patchedGroundProps(current, { key, value, alternate }))
}

function replacedAlternative(key: string, value: unknown): string | undefined {
  if (key === 'color') return 'texture'
  return key === 'texture' && value !== '' ? 'color' : undefined
}

function patchedGroundProps(current: Record<string, unknown> | undefined, { key, value, alternate }: { key: string; value: unknown; alternate?: string }): Record<string, unknown> {
  const next = { ...current }
  if (alternate) delete next[alternate]
  if (value === undefined) delete next[key]
  else next[key] = value
  return next
}

function dropInheritedLayers(scene: SceneJson, entity: SceneEntityJson, prefabs: Record<string, PrefabJson>): SceneJson {
  const inherited = entity.prefab ? prefabs[entity.prefab]?.components.find(({ type }) => type === 'Model') : undefined
  return Object.hasOwn(inherited?.props ?? {}, 'groundMaterials')
    ? ops.setComponentProp(scene, entity.name, 'Model', 'groundMaterials', { layers: [] }, prefabs)
    : ops.clearComponentOverride(scene, entity.name, 'Model', 'groundMaterials')
}
