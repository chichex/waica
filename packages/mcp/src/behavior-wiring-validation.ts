import type { SceneComponentJson } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { doorFindings } from './door-validation.js'
import { shooterFindings } from './shooter-validation.js'
import type { ComponentSite, ValidationContext, ValidationFinding } from './validation-context.js'

/**
 * Behaviors wired so they cannot do their job (issue #347): a Door that
 * opens on interact where nothing interacts, a Shooter whose shots cannot
 * fire or hurt. Judged on what the entity holds and what its prefabs are
 * made of, before Play.
 */
export function prefabWiringFindings(components: readonly SceneComponentJson[], site: ComponentSite, context: ValidationContext): ValidationFinding[] {
  return [
    ...doorFindings(components, site, { id: context.manifest.id, components: context.componentRegistry }),
    ...shooterFindings(components, site, context.prefabs),
  ]
}

/** A scene entity's own components and overrides, and what it ends up with over its prefab. */
export interface EntityWiring {
  readonly inline: readonly SceneComponentJson[]
  readonly overrides: Record<string, unknown>
  effective(): SceneComponentJson[]
}

/** Whether the entity holds its own `type`, or overrides one of `keys` of its prefab's. */
function changes(entity: EntityWiring, type: string, keys: readonly string[]): boolean {
  const patch = objectRecord(entity.overrides[type])
  return entity.inline.some((component) => component.type === type) || keys.some((key) => Object.hasOwn(patch, key))
}

/**
 * The same checks on a scene entity, only for what it changes: its own Door
 * or a `Door.trigger` override, its own Shooter or a `Shooter.projectile`
 * override. A plain instance keeps its prefab's findings as the one source.
 */
export function entityWiringFindings(entity: EntityWiring, site: ComponentSite, context: ValidationContext): ValidationFinding[] {
  const findings: ValidationFinding[] = []
  if (changes(entity, 'Door', ['trigger'])) {
    findings.push(...doorFindings(entity.effective(), site, { id: context.manifest.id, components: context.componentRegistry }))
  }
  if (changes(entity, 'Shooter', ['projectile'])) findings.push(...shooterFindings(entity.effective(), site, context.prefabs))
  return findings
}
