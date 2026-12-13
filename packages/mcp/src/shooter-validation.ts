import type { PrefabJson, SceneComponentJson } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { componentList } from './component-validation.js'
import type { ComponentSite, ValidationFinding } from './validation-context.js'

/** The prefab a Shooter names in `projectile`, when it names one. */
function projectileRef(shooter: SceneComponentJson): string | undefined {
  const value = objectRecord(shooter.props).projectile
  return typeof value === 'string' && value ? value : undefined
}

/**
 * What a Shooter's shot lacks to do its job, as the code and the change to
 * make; null when it has what it needs. Without a Projectile the Shooter
 * never fires (issue #201). In 2D a Projectile hurts only what its own
 * Hitbox overlaps, so without one it stops at walls and hurts nothing; in
 * 3D it hurts the body its ray reaches and needs no Hitbox (ADR 0035).
 */
function shotProblem(shot: PrefabJson, ref: string, site: ComponentSite): Pick<ValidationFinding, 'code' | 'message'> | null {
  const types = new Set(componentList(shot.components).map((component) => component.type))
  if (!types.has('Projectile')) {
    return { code: 'shooter-without-projectile', message: `Shooter on "${site.ref}" fires "${ref}", which has no Projectile, so it never fires. Add a Projectile to "${ref}".` }
  }
  if (site.space === '2d' && !types.has('Hitbox')) {
    return {
      code: 'projectile-without-hitbox',
      message: `Shooter on "${site.ref}" fires "${ref}", whose Projectile has no Hitbox: in 2D a shot stops at walls but hurts nothing. Add a Hitbox to "${ref}" whose collidesWith names what it should hurt.`,
    }
  }
  return null
}

/**
 * `shooter-without-projectile` and `projectile-without-hitbox` (issue #347):
 * a Shooter whose `projectile` prefab cannot fire, or in 2D cannot hurt.
 * The runtime warns of the first once it tries a shot and says nothing of
 * the second. A prefab that does not exist is `broken-prefab-ref`.
 */
export function shooterFindings(components: readonly SceneComponentJson[], site: ComponentSite, prefabs: ReadonlyMap<string, PrefabJson>): ValidationFinding[] {
  const shooter = components.find((component) => component.type === 'Shooter')
  const ref = shooter && projectileRef(shooter)
  const shot = ref === undefined ? undefined : prefabs.get(ref)
  const problem = shot && ref !== undefined ? shotProblem(shot, ref, site) : null
  return problem ? [{ severity: 'warning', ...problem, file: site.file, ref: `${site.ref}:Shooter.projectile` }] : []
}
