import type { Component } from '../component.js'
import { componentClassOf } from '../component-registry.js'
import type { Entity } from '../entity.js'
import { entityPath } from '../entity-hierarchy.js'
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

/** Whether an entity has a component that can keep state, whatever it holds now. */
const canKeepState = (entity: Entity): boolean => entity.components.some((component) => component.saveState !== undefined)

/** A path as one key, its JSON: names that hold any character keep two paths apart (["a/b"] is not ["a", "b"]). */
const pathKey = (path: readonly string[]): string => JSON.stringify(path)

/** A path as a warning shows it: a root by its name, as before parents, a child by its path's JSON. */
const shownPath = (path: readonly string[]): string => (path.length === 1 ? `named ${JSON.stringify(path[0])}` : `at the path ${pathKey(path)}`)

/**
 * Every live entity with at least one component that keeps state (ADR 0037),
 * in entity order, named by its path: its ancestors' names, then its own (ADR
 * 0050). Entities without such a component are left out. Of those that share
 * a path and can keep state, only the first is saved, holding state or not,
 * since a load finds that same one (see entityAt).
 */
export function captureEntities(entities: readonly Entity[]): SavedEntity[] {
  const saved: SavedEntity[] = []
  const paths = new Set<string>()
  for (const entity of entities) {
    if (!canKeepState(entity)) continue
    const components = entityComponents(entity)
    const empty = Object.keys(components).length === 0
    const path = entityPath(entity)
    if (paths.has(pathKey(path))) {
      if (!empty) console.warn(`[waica] saves: two entities ${shownPath(path)} keep state; only the first is saved`)
      continue
    }
    paths.add(pathKey(path))
    if (!empty) saved.push({ path, components })
  }
  return saved
}

/** The live entity a saved path names: the first at that path that can keep state, the one capture saved. */
function entityAt(entities: readonly Entity[], path: readonly string[]): Entity | undefined {
  const key = pathKey(path)
  return entities.find((entity) => entity.name === path[path.length - 1] && canKeepState(entity) && pathKey(entityPath(entity)) === key)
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
