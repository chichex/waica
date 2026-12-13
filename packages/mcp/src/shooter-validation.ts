import type { PrefabJson, SceneComponentJson } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { componentList } from './component-validation.js'
import type { ComponentSite, ValidationFinding } from './validation-context.js'

/** The prefab a Shooter names in `projectile`; '' when it names none (its default). */
function projectileRef(shooter: SceneComponentJson): string {
  const value = objectRecord(shooter.props).projectile
  return typeof value === 'string' ? value : ''
}

/** The speed a shot's Projectile sets, when it sets a number that never flies: 0 or less. */
function stillSpeed(shot: PrefabJson): number | undefined {
  const projectile = componentList(shot.components).find((component) => component.type === 'Projectile')
  const speed = objectRecord(projectile?.props).speed
  return typeof speed === 'number' && speed <= 0 ? speed : undefined
}

/**
 * What a Shooter's shot lacks to do its job, as the code and the change to
 * make; null when it has what it needs. Without a Projectile, or with one
 * that has no speed, the Shooter never fires (issue #201). In 2D a
 * Projectile hurts only what its own Hitbox overlaps, so without one it
 * stops at walls and hurts nothing; in 3D it hurts the body its ray reaches
 * and needs no Hitbox (ADR 0035).
 */
function shotProblem(shot: PrefabJson, ref: string, site: ComponentSite): Pick<ValidationFinding, 'code' | 'message'> | null {
  const types = new Set(componentList(shot.components).map((component) => component.type))
  const fires = `Shooter on "${site.ref}" fires "${ref}"`
  if (!types.has('Projectile')) {
    return { code: 'shooter-without-projectile', message: `${fires}, which has no Projectile, so it never fires. Add a Projectile to "${ref}".` }
  }
  const speed = stillSpeed(shot)
  if (speed !== undefined) {
    return { code: 'shooter-without-projectile', message: `${fires}, whose Projectile has speed ${speed}, so it never fires. Set its speed above 0.` }
  }
  if (site.space === '2d' && !types.has('Hitbox')) {
    return {
      code: 'projectile-without-hitbox',
      message: `${fires}, whose Projectile has no Hitbox: in 2D a shot stops at walls but hurts nothing. Add a Hitbox to "${ref}" whose collidesWith names what it should hurt.`,
    }
  }
  return null
}

/** What is wrong with a Shooter's `projectile`, or null; a prefab that does not exist is `broken-prefab-ref`'s. */
function shooterProblem(shooter: SceneComponentJson, site: ComponentSite, prefabs: ReadonlyMap<string, PrefabJson>): Pick<ValidationFinding, 'code' | 'message'> | null {
  const ref = projectileRef(shooter)
  if (ref === '') {
    return { code: 'shooter-without-projectile', message: `Shooter on "${site.ref}" has no projectile prefab, so it never fires. Set projectile to a prefab with a Projectile.` }
  }
  const shot = prefabs.get(ref)
  return shot ? shotProblem(shot, ref, site) : null
}

/**
 * `shooter-without-projectile` and `projectile-without-hitbox` (issue #347):
 * a Shooter that never fires (no projectile prefab, one without a
 * Projectile, or a Projectile with no speed), or in 2D whose shots cannot
 * hurt. The runtime warns of the first once it tries a shot and says
 * nothing of the second.
 */
export function shooterFindings(components: readonly SceneComponentJson[], site: ComponentSite, prefabs: ReadonlyMap<string, PrefabJson>): ValidationFinding[] {
  const shooter = components.find((component) => component.type === 'Shooter')
  if (!shooter) return []
  const problem = shooterProblem(shooter, site, prefabs)
  return problem ? [{ severity: 'warning', ...problem, file: site.file, ref: `${site.ref}:Shooter.projectile` }] : []
}
