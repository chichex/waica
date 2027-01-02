import type { ValidationFinding } from './validation.js'

const COLLISION_LAYER_PATTERN = /^[a-z][a-z0-9-]*$/

/** Which component's props a check reads, and who owns the block: the words and refs a finding uses. */
interface CategoryScope {
  component: string
  owner: string | undefined
  file: string
}

function fieldRef({ owner, component }: CategoryScope, field: string): string {
  return owner ? `${owner}:${component}.${field}` : `${component}.${field}`
}

/** The props that list layers, each entry with the mask's rules. */
type LayerList = 'collidesWith' | 'passesThrough'

/** Collision-category findings for one authored Hitbox props block. */
export function collisionCategoryFindings(value: unknown, file: string, owner?: string): ValidationFinding[] {
  return categoryFindings(value, { component: 'Hitbox', owner, file }, ['collidesWith'])
}

/**
 * The same findings for a Collider's props block, which reuses the Hitbox's
 * layer and mask (ADR 0016) and lists the layers it goes through (ADR 0097).
 */
export function colliderCategoryFindings(value: unknown, file: string, owner?: string): ValidationFinding[] {
  return categoryFindings(value, { component: 'Collider', owner, file }, ['collidesWith', 'passesThrough'])
}

function categoryFindings(value: unknown, scope: CategoryScope, lists: readonly LayerList[]): ValidationFinding[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const { component, file } = scope
  const props = value as Record<string, unknown>
  const findings: ValidationFinding[] = []
  if (
    Object.hasOwn(props, 'layer') &&
    (typeof props.layer !== 'string' || !COLLISION_LAYER_PATTERN.test(props.layer))
  ) {
    findings.push({
      severity: 'error',
      code: 'invalid-collision-layer',
      message:
        `${component}.layer must start with a lowercase letter and contain only lowercase letters, digits, or hyphens; "*" is mask-only.`,
      file,
      ref: fieldRef(scope, 'layer'),
    })
  }
  for (const field of lists) {
    if (Object.hasOwn(props, field)) findings.push(...layerListFindings(props[field], scope, field))
  }
  return findings
}

function layerListFindings(list: unknown, scope: CategoryScope, field: LayerList): ValidationFinding[] {
  if (Array.isArray(list)) return layerEntryFindings(list, scope, field)
  const { component, file } = scope
  return [{
    severity: 'error',
    code: 'invalid-collision-mask',
    message: `${component}.${field} must be a list of strings.`,
    file,
    ref: fieldRef(scope, field),
  }]
}

/** Findings for each entry of an authored layer list, in list order. */
function layerEntryFindings(entries: readonly unknown[], scope: CategoryScope, field: LayerList): ValidationFinding[] {
  const { component, file } = scope
  const findings: ValidationFinding[] = []
  const seen = new Set<string>()
  entries.forEach((entry, index) => {
    const ref = fieldRef(scope, `${field}[${index}]`)
    if (typeof entry !== 'string') {
      findings.push({
        severity: 'error',
        code: 'invalid-collision-mask',
        message: `${component}.${field} entry ${index + 1} must be a string.`,
        file,
        ref,
      })
      return
    }
    if (entry !== '*' && !COLLISION_LAYER_PATTERN.test(entry)) {
      findings.push({
        severity: 'error',
        code: 'invalid-collision-mask',
        message: `${component}.${field} entry "${entry}" is invalid; use "*" or a valid Collision Layer.`,
        file,
        ref,
      })
      return
    }
    if (seen.has(entry)) {
      findings.push({
        severity: 'warning',
        code: 'duplicate-collision-mask-entry',
        message: `Duplicate ${component}.${field} entry "${entry}" has no additional effect.`,
        file,
        ref,
      })
    }
    seen.add(entry)
  })
  return findings
}
