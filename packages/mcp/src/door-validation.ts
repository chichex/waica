import type { ComponentClass, SceneComponentJson } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import type { ComponentSite, ValidationFinding } from './validation-context.js'

/** What a Door's interact check knows of the archetype: its id and whether it registers an `Interactable`. */
export interface DoorArchetype {
  readonly id: string
  readonly components: Readonly<Record<string, ComponentClass>>
}

/**
 * Why a `trigger: 'interact'` Door can never open here, as the change to
 * make; null when it can. Only an Interactable the interact scan finds
 * opens one (issue #201), and the scan is the 2D top-down and isometric
 * players': in 3D there is none, an archetype that registers no
 * Interactable (the platformer, the third person) gives its players none
 * to run, and without a sibling Interactable there is nothing to find.
 */
function neverOpens(components: readonly SceneComponentJson[], site: ComponentSite, archetype: DoorArchetype): string | null {
  if (site.space === '3d') return 'in 3D nothing runs the interact scan, so it never opens. Set trigger to "touch".'
  if (!Object.hasOwn(archetype.components, 'Interactable')) {
    return `the "${archetype.id}" archetype has no Interactable and its player runs no interact scan, so it never opens. Set trigger to "touch".`
  }
  if (components.some((component) => component.type === 'Interactable')) return null
  return 'no sibling Interactable, so the interact scan never finds it and it never opens. Add an Interactable beside it, or set trigger to "touch".'
}

/**
 * `door-interact-never-opens` (issue #347): a Door with `trigger: 'interact'`
 * that nothing can interact with. The runtime warns only in 3D and without
 * a sibling Interactable, and only once Play reaches it.
 */
export function doorFindings(components: readonly SceneComponentJson[], site: ComponentSite, archetype: DoorArchetype): ValidationFinding[] {
  const door = components.find((component) => component.type === 'Door')
  if (objectRecord(door?.props).trigger !== 'interact') return []
  const problem = neverOpens(components, site, archetype)
  if (problem === null) return []
  return [{ severity: 'warning', code: 'door-interact-never-opens', message: `Door on "${site.ref}" has trigger:"interact", but ${problem}`, file: site.file, ref: `${site.ref}:Door.trigger` }]
}
