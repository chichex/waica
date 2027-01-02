import { CharacterMotor } from '@waica/behaviors'
import { authoringDefaults, Collider, MODEL_COLLIDER_SHAPES, RigidBody, type ComponentClass, type ListItemSpec, type ParamSpec, type SceneComponentJson } from '@waica/engine'
import { colliderCategoryFindings } from './collision-category-validation.js'
import { isJsonObject, objectRecord } from './component-metadata.js'
import type { FindingCode, ValidationFinding } from './validation-context.js'

const shown = (value: unknown): string => JSON.stringify(value) ?? String(value)

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const isVector3 = (value: unknown, accepts: (part: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length === 3 && value.every(accepts)

const isPositive = (value: unknown): boolean => isFiniteNumber(value) && value > 0

/** A `vector2-list` value: at least one `[x, y]` pair of finite numbers. */
const isVector2List = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((point) => Array.isArray(point) && point.length === 2 && point.every(isFiniteNumber))

/** Why `value` breaks the range the param's spec declares, or null when it fits. */
function rangeProblem(name: string, spec: ParamSpec, value: unknown): string | null {
  if (!isFiniteNumber(value)) return `${name} must be a finite number; got ${shown(value)}.`
  const { min, max } = spec
  if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
    if (min !== undefined && max !== undefined) return `${name} must be a number from ${min} to ${max}; got ${shown(value)}.`
    return `${name} must be at ${max === undefined ? `least ${min}` : `most ${max}`}; got ${shown(value)}.`
  }
  return null
}

/**
 * Why `value` breaks what the param's own spec declares — its `options`, its
 * `vector3` or `vector2-list` kind, or the range of a number — or null. Read from the class, so
 * the inspector and `validate_project` never disagree on a range.
 */
function specProblem({ name, spec, numeric }: { name: string; spec: ParamSpec; numeric: boolean }, value: unknown): string | null {
  if (spec.options) {
    return typeof value === 'string' && spec.options.includes(value) ? null : `${name} must be one of ${spec.options.join(', ')}; got ${shown(value)}.`
  }
  if (spec.kind === 'vector3') return isVector3(value, isFiniteNumber) ? null : `${name} must be three finite numbers [x, y, z]; got ${shown(value)}.`
  if (spec.kind === 'vector2-list') {
    return isVector2List(value) ? null : `${name} must be a list of at least one [x, y] point of finite numbers; got ${shown(value)}.`
  }
  return numeric ? rangeProblem(name, spec, value) : null
}

/** The params of `record` that break their own spec, in the spec's order; one whose default is a number has to be one. */
function paramProblems({ params, value: defaults }: ListItemSpec, record: Record<string, unknown>, skip: readonly string[]): Array<[string, string]> {
  const found: Array<[string, string]> = []
  for (const [name, spec] of Object.entries(params)) {
    if (skip.includes(name) || !Object.hasOwn(record, name)) continue
    const problem = specProblem({ name, spec, numeric: typeof defaults[name] === 'number' }, record[name])
    if (problem !== null) found.push([name, problem])
  }
  return found
}

/** The authored params of `Class` (those its inspector declares) that break their own spec, in the spec's order. */
export function specProblems(Class: ComponentClass, record: Record<string, unknown>, skip: readonly string[]): Array<[string, string]> {
  return paramProblems({ params: Class.params ?? {}, value: authoringDefaults(Class) }, record, skip)
}

/** A box's `size` is three positive numbers, more than the vector its spec declares. */
function sizeProblems(record: Record<string, unknown>): Array<[string, string]> {
  if (!Object.hasOwn(record, 'size') || isVector3(record.size, isPositive)) return []
  return [['size', `size must be three positive numbers [x, y, z]; got ${shown(record.size)}.`]]
}

/**
 * A capsule shorter than twice its radius would silently simulate as a
 * sphere of diameter 2 * radius, taller than declared (the runtime refuses
 * it). Judged on the values the body would get: authored or the defaults.
 */
function capsuleProblems(record: Record<string, unknown>, flagged: readonly string[]): Array<[string, string]> {
  const defaults = authoringDefaults(Collider)
  const shape = Object.hasOwn(record, 'shape') ? record.shape : defaults.shape
  const radius = Object.hasOwn(record, 'radius') ? record.radius : defaults.radius
  const height = Object.hasOwn(record, 'height') ? record.height : defaults.height
  if (shape !== 'capsule' || flagged.includes('radius') || flagged.includes('height')) return []
  if (!isFiniteNumber(radius) || !isFiniteNumber(height) || height >= 2 * radius) return []
  return [['height', `height must be at least twice the radius for a capsule (${2 * radius}); got ${shown(height)}.`]]
}

/** What is wrong with a shape, a Collider's own or an extra one: each param by its spec, a box's size and a capsule's height. */
function shapeProblems(spec: ListItemSpec, record: Record<string, unknown>, skip: readonly string[]): Array<[string, string]> {
  const problems = [...sizeProblems(record), ...paramProblems(spec, record, ['size', ...skip])]
  return [...problems, ...capsuleProblems(record, problems.map(([field]) => field))]
}

/** The extra shapes that are none (ADR 0072), each problem at its place in the list; the runtime builds no body with one of them. */
function extraShapesProblems({ shapes }: Record<string, unknown>): Array<[string, string]> {
  if (shapes === undefined) return []
  if (!Array.isArray(shapes)) return [['shapes', `shapes must be a list of shapes; got ${shown(shapes)}.`]]
  return shapes.flatMap((item: unknown, index): Array<[string, string]> => {
    const place = `shapes[${index}]`
    if (!isJsonObject(item)) return [[place, `${place} must be an object with a shape; got ${shown(item)}.`]]
    return shapeProblems(Collider.params.shapes.item, item, []).map(([field, message]) => [`${place}.${field}`, `${place}.${message}`])
  })
}

/** A Collider's `enabled` is a boolean (issue #573), which no spec of the class says how to check. */
function enabledProblems({ enabled }: Record<string, unknown>): Array<[string, string]> {
  if (enabled === undefined || typeof enabled === 'boolean') return []
  return [['enabled', `enabled must be true or false; got ${shown(enabled)}.`]]
}

/** One error finding per problem, at `<ref>:<component>.<field>`. */
export function toFindings(problems: Array<[string, string]>, where: { code: FindingCode; component: string; file: string; ref: string }): ValidationFinding[] {
  const { code, component, file, ref } = where
  return problems.map(([field, message]) => ({ severity: 'error', code, message: `${component} ${message}`, file, ref: `${ref}:${component}.${field}` }))
}

/**
 * The authored Collider params that Rapier cannot take or that mean nothing
 * (issue #159 CA-13), one error per field: the shape and ranges come from
 * `Collider.params`, a box's size must be positive, a capsule at least twice
 * its radius tall, each extra shape follows the same rules, and the layer and
 * mask follow the Hitbox's.
 */
export function colliderParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const record = objectRecord(props)
  const own = { params: Collider.params, value: authoringDefaults(Collider) }
  const shapes = [...shapeProblems(own, record, ['layer', 'collidesWith', 'passesThrough']), ...extraShapesProblems(record)]
  const problems = [...enabledProblems(record), ...shapes]
  const findings = toFindings(problems, { code: 'invalid-collider-param', component: 'Collider', file, ref })
  // The layer and mask rules are the Hitbox's (ADR 0016), `passesThrough`'s too; a Collider's errors are reported as its own params.
  for (const finding of colliderCategoryFindings(record, file, ref)) {
    findings.push(finding.severity === 'error' ? { ...finding, code: 'invalid-collider-param' } : finding)
  }
  return findings
}

// Hinge fields are checked as a unit on the effective props, not on individual overrides.
const HINGE_FIELDS = Object.keys(RigidBody.params).filter((field) => field.startsWith('hinge'))

/**
 * The authored RigidBody params the body cannot be built from (PR #161
 * review): a `type` outside its options, a number outside the range
 * `RigidBody.params` declares, a `velocity` that is not three finite numbers.
 */
export function rigidBodyParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const problems = specProblems(RigidBody, objectRecord(props), HINGE_FIELDS)
  return toFindings(problems, { code: 'invalid-rigid-body-param', component: 'RigidBody', file, ref })
}

/**
 * The authored CharacterMotor params outside the ranges `CharacterMotor.params`
 * declare (issue #166 CA-14): a negative or oversized `turnSpeed`, a `speed`
 * or `jumpSpeed` outside its range; the action names are free text.
 */
export function characterMotorParamFindings(props: unknown, file: string, ref: string): ValidationFinding[] {
  const problems = specProblems(CharacterMotor, objectRecord(props), [])
  return toFindings(problems, { code: 'invalid-character-motor-param', component: 'CharacterMotor', file, ref })
}

const finding = (code: 'rigid-body-without-collider' | 'character-motor-without-body' | 'mover-without-body', message: string, where: { file: string; ref: string }): ValidationFinding => ({
  severity: 'error',
  code,
  message,
  ...where,
})

/** The authored props of the component of `type` the runtime reads (`entity.get`: the first); empty without one. */
export function propsOf(components: readonly SceneComponentJson[], type: string): Record<string, unknown> {
  return objectRecord(components.find((component) => component.type === type)?.props)
}

/** The `type` the RigidBody ends up with: its own prop, or the dynamic default. */
function rigidBodyType(components: readonly SceneComponentJson[]): unknown {
  const rigid = propsOf(components, 'RigidBody')
  return Object.hasOwn(rigid, 'type') ? rigid.type : 'dynamic'
}

/**
 * What keeps a Collider that takes the shape of its Model from having a body
 * (issue #466): a `mesh` beside a RigidBody, and no Model with a file beside it.
 */
function modelShapeProblems(components: readonly SceneComponentJson[]): Array<[string, string]> {
  const shape = MODEL_COLLIDER_SHAPES.find((candidate) => candidate === propsOf(components, 'Collider').shape)
  if (!shape) return []
  const problems: Array<[string, string]> = []
  const platform = propsOf(components, 'Collider').sensor !== true && components.some(({ type }) => type === 'MovingPlatform')
  if (shape === 'mesh' && (platform || components.some(({ type }) => type === 'RigidBody'))) {
    const mover = platform ? 'MovingPlatform' : 'RigidBody'
    problems.push(['shape', `shape "mesh" is for the fixed things and the sensors of the level, so it creates no body beside a ${mover}; use "hull" for something that moves.`])
  }
  const { src } = propsOf(components, 'Model')
  if (typeof src !== 'string' || src === '') {
    problems.push(['shape', `shape "${shape}" is taken from the glb of a Model on the same entity, and there is no Model with a src; no body is created.`])
  }
  return problems
}

function navigationLimitsInactive(props: Record<string, unknown>): boolean {
  return props.multiFloor !== true && ['dropHeight', 'jumpHeight', 'jumpDistance'].some((name) => Object.hasOwn(props, name))
}

/**
 * Entity-level physics findings from the components it ends up with, prefab,
 * overrides and inline (issue #159 CA-14, CA-20): a RigidBody needs a Collider
 * beside it, a CharacterMotor, a Patrol or a Chaser needs a Collider and a
 * kinematic RigidBody, and a Collider that takes the shape of its Model needs
 * one with a file and, for a `mesh`, no RigidBody.
 */
export function physicsCompositionFindings(components: readonly SceneComponentJson[], file: string, ref: string): ValidationFinding[] {
  const types = new Set(components.map((component) => component.type))
  const findings = toFindings(modelShapeProblems(components), { code: 'invalid-collider-param', component: 'Collider', file, ref })
  if (types.has('RigidBody') && !types.has('Collider')) {
    findings.push(finding('rigid-body-without-collider', `Entity "${ref}" has a RigidBody but no Collider; no body is created.`, { file, ref }))
  }
  const kinematic = types.has('Collider') && types.has('RigidBody') && rigidBodyType(components) === 'kinematic'
  if (types.has('CharacterMotor') && !kinematic) {
    findings.push(
      finding('character-motor-without-body', `Entity "${ref}" has a CharacterMotor, which needs a Collider and a kinematic RigidBody beside it; it does nothing without them.`, { file, ref }),
    )
  }
  return [...findings, ...moverFindings(components, types, { kinematic, file, ref })]
}

/** In 3D, Patrol and Chaser share the same body and navigation options. */
function moverFindings(components: readonly SceneComponentJson[], types: ReadonlySet<string>, { kinematic, file, ref }: { kinematic: boolean; file: string; ref: string }): ValidationFinding[] {
  const findings: ValidationFinding[] = []
  for (const mover of ['Patrol', 'Chaser']) {
    if (!types.has(mover)) continue
    if (!kinematic) findings.push(
      finding('mover-without-body', `Entity "${ref}" has a ${mover}, which in a 3D scene walks through a Collider and a kinematic RigidBody beside it; it does nothing without them.`, { file, ref }),
    )
    if (navigationLimitsInactive(propsOf(components, mover))) {
      findings.push({ severity: 'warning', code: 'navigation-limits-without-multi-floor', message: `${mover} ignores drop and jump limits unless multiFloor is true.`, file, ref: `${ref}:${mover}` })
    }
  }
  return findings
}
