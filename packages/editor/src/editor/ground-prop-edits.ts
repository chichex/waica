import { resolvePrefabChildren, type PrefabJson, type SceneComponentJson, type SceneEntityJson, type SceneJson, type SceneSpace } from '@waica/engine'
import * as ops from '../scene/ops'
import type { ComponentPropPatch } from './inspector/inspector-props'

export function isGroundModel(component: SceneComponentJson): boolean {
  return component.type === 'Model' && Object.hasOwn(component.props ?? {}, 'heightmap')
}

const MATERIAL_PROPS = new Set(['color', 'texture', 'texturePeriod', 'groundMaterials'])
const GROUND_NUMBERS = new Set(['texturePeriod', 'width', 'length', 'maxHeight'])

export function isGroundNumber(key: string): boolean {
  return GROUND_NUMBERS.has(key)
}

export function texturePeriodProblem(value: number): string | undefined {
  return value <= 0 ? 'Texture period must be positive.' : undefined
}

export function isGroundMaterialKey(component: SceneComponentJson, key: string): boolean {
  return MATERIAL_PROPS.has(key) && isGroundModel(component)
}

export function sceneGroundOverrideKeys(entity: SceneEntityJson, prefabs: Record<string, PrefabJson>, space: SceneSpace | undefined): string[] {
  if (space !== '3d') return []
  const keys = Object.keys(entity.overrides?.Model ?? {}).filter((key) => MATERIAL_PROPS.has(key))
  return keys.length && ops.resolveComponents(entity, prefabs).some(isGroundModel) ? keys : []
}

/** The materials that cannot move from this 3D instance to its prefab definition. */
export function sceneGroundOverrides(entity: SceneEntityJson, prefabs: Record<string, PrefabJson>, space: SceneSpace | undefined): SceneEntityJson {
  const kept: SceneEntityJson = { name: entity.name }
  if (space !== '3d') return kept
  const rootKeys = sceneGroundOverrideKeys(entity, prefabs, space)
  if (rootKeys.length) kept.overrides = { Model: selectProps(entity.overrides?.Model ?? {}, rootKeys) }
  if (entity.childOverrides) {
    const children = resolvePrefabChildren(entity, prefabs)
    const entries = Object.entries(entity.childOverrides).flatMap(([name, byType]) => {
      const child = children.find((candidate) => candidate.name === name)
      const props = child?.components?.some(isGroundModel) && materialProps(byType.Model)
      return props ? [[name, { Model: props }] as const] : []
    })
    if (entries.length) kept.childOverrides = Object.fromEntries(entries)
  }
  return kept
}

function materialProps(props: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!props) return undefined
  const keys = Object.keys(props).filter((key) => MATERIAL_PROPS.has(key))
  return keys.length ? selectProps(props, keys) : undefined
}

function selectProps(props: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, props[key]]))
}

type GroundPropTarget = ComponentPropPatch & { entity: string }

export function isStructuralGroundEdit(scene: SceneJson, { entity, componentType, key }: Omit<GroundPropTarget, 'value'>, prefabs: Record<string, PrefabJson>): boolean {
  if (scene.render?.space !== '3d' || componentType !== 'Model' || !isGroundEditKey(key)) return false
  const target = ops.findEntity(scene, entity)
  return target !== undefined && ops.resolveComponents(target, prefabs).some(isGroundModel)
}

/** The props that rebuild a ground: its height image, size, base look and materials. */
export function isGroundEditKey(key: string): boolean {
  return key === 'heightmap' || key === 'matte' || isGroundNumber(key) || MATERIAL_PROPS.has(key)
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
