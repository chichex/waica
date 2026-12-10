import type { Component } from '../component.js'
import { componentClassOf } from '../component-registry.js'
import type { Entity } from '../entity.js'
import { isSaveValue, type SavedEntity, type SaveValue } from './save-file.js'

const nameOf = (component: Component): string => componentClassOf(component).componentName

/** What one component keeps, or undefined: nothing to keep, not JSON, or a throw (reported, never fatal to the save). */
function componentState(entity: Entity, component: Component): SaveValue | undefined {
  if (!component.saveState) return undefined
  let state: unknown
  try {
    state = component.saveState()
  } catch (error) {
    console.error(`[waica] saves: "${nameOf(component)}" on "${entity.name}" failed to save its state: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
  if (state === undefined) return undefined
  // Read back through JSON on load: only what survives it may be kept.
  if (isSaveValue(state)) return structuredClone(state)
  console.warn(`[waica] saves: "${nameOf(component)}" on "${entity.name}" returned state that is not JSON; it is not saved`)
  return undefined
}

function entityComponents(entity: Entity): Record<string, SaveValue> {
  const components: Record<string, SaveValue> = {}
  for (const component of entity.components) {
    const name = nameOf(component)
    if (Object.hasOwn(components, name)) continue
    const state = componentState(entity, component)
    if (state !== undefined) components[name] = state
  }
  return components
}

/**
 * Every live entity with at least one component that keeps state (ADR 0034),
 * in entity order. Entities without such a component are left out; of two
 * that share a name, only the first is saved, since a load could not tell
 * them apart.
 */
export function captureEntities(entities: readonly Entity[]): SavedEntity[] {
  const saved: SavedEntity[] = []
  const names = new Set<string>()
  for (const entity of entities) {
    const components = entityComponents(entity)
    if (Object.keys(components).length === 0) continue
    if (names.has(entity.name)) {
      console.warn(`[waica] saves: two entities named "${entity.name}" keep state; only the first is saved`)
      continue
    }
    names.add(entity.name)
    saved.push({ path: [entity.name], components })
  }
  return saved
}

/** The live entity a saved path names: by name today, by its ancestors' names too once entities have parents (#299). */
function entityAt(entities: readonly Entity[], path: readonly string[]): Entity | undefined {
  return path.length === 1 ? entities.find((entity) => entity.name === path[0]) : undefined
}

function restoreComponent(entity: Entity, component: Component, state: SaveValue): void {
  try {
    component.restoreState?.(structuredClone(state))
  } catch (error) {
    console.error(`[waica] saves: "${nameOf(component)}" on "${entity.name}" failed to restore its state: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Hands each saved component its state back, in the save's order. An entity
 * or a component the scene no longer has (a game update removed it) is
 * skipped: the save outlives the scene it was taken in.
 */
export function restoreEntities(entities: readonly Entity[], saved: readonly SavedEntity[]): void {
  for (const { path, components } of saved) {
    const entity = entityAt(entities, path)
    if (!entity) continue
    for (const [name, state] of Object.entries(components)) {
      const component = entity.components.find((candidate) => nameOf(candidate) === name)
      if (component) restoreComponent(entity, component, state)
    }
  }
}
