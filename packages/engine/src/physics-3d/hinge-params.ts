import type { Vec3Json } from '../scene-camera-3d.js'

export const HINGE_DEFAULTS = {
  hingeEnabled: false,
  hingePivot: [0, 0, 0] satisfies Vec3Json,
  hingeAxis: [0, 1, 0] satisfies Vec3Json,
  hingeLimits: false,
  hingeMinAngle: -110,
  hingeMaxAngle: 110,
  hingeReturn: false,
  hingeReturnAngle: 0,
  hingeStiffness: 20,
  hingeDamping: 8,
}

export const HINGE_ANGLE_RANGE = { min: -180, max: 180 }

/** The fields of a RigidBody, before narrowing untrusted authoring data. */
type HingeProps = Partial<Record<keyof typeof HINGE_DEFAULTS | 'hingeTarget', unknown>>

type HingeProblem = [field: keyof HingeProps, message: string]

interface HingeParams {
  pivot: Vec3Json
  axis: Vec3Json
  target?: string
  limits?: [min: number, max: number]
  returning?: { angle: number; stiffness: number; damping: number }
}

type HingeConfig = { kind: 'off' } | { kind: 'invalid'; problems: HingeProblem[] } | { kind: 'hinge'; params: HingeParams }

export const rapierNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(Math.fround(value))

const isAngle = (value: unknown): value is number =>
  rapierNumber(value) && value >= HINGE_ANGLE_RANGE.min && value <= HINGE_ANGLE_RANGE.max

const isGain = (value: unknown): value is number => rapierNumber(value) && value >= 0

const isTarget = (value: unknown): value is string | null | undefined =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() !== '')

function vectorOf(value: unknown): Vec3Json | null {
  if (!Array.isArray(value) || value.length !== 3) return null
  const parts: readonly unknown[] = value
  const [x, y, z] = parts
  return rapierNumber(x) && rapierNumber(y) && rapierNumber(z) ? [x, y, z] : null
}

function unitAxis(value: unknown): Vec3Json | null {
  const axis = vectorOf(value)
  if (!axis) return null
  const length = Math.hypot(...axis)
  return length > 0 ? [axis[0] / length, axis[1] / length, axis[2] / length] : null
}

function limitsOf(props: HingeProps, problems: HingeProblem[]): HingeParams['limits'] {
  const { hingeLimits: enabled, hingeMinAngle: min, hingeMaxAngle: max } = { ...HINGE_DEFAULTS, ...props }
  if (enabled === false) return undefined
  if (enabled !== true) problems.push(['hingeLimits', 'hingeLimits must be a boolean.'])
  if (!isAngle(min)) problems.push(['hingeMinAngle', 'hingeMinAngle must be an angle from -180 to 180 degrees.'])
  if (!isAngle(max)) problems.push(['hingeMaxAngle', 'hingeMaxAngle must be an angle from -180 to 180 degrees.'])
  if (!isAngle(min) || !isAngle(max)) return undefined
  if (min <= max) return [min, max]
  problems.push(['hingeMaxAngle', 'hingeMaxAngle must be at least hingeMinAngle.'])
  return undefined
}

function withinLimits(angle: number, limits: HingeParams['limits']): boolean {
  return !limits || (angle >= limits[0] && angle <= limits[1])
}

function returnOf(props: HingeProps, limits: HingeParams['limits'], problems: HingeProblem[]): HingeParams['returning'] {
  const { hingeReturn: enabled, hingeReturnAngle: angle, hingeStiffness: stiffness, hingeDamping: damping } = { ...HINGE_DEFAULTS, ...props }
  if (enabled === false) return undefined
  if (enabled !== true) problems.push(['hingeReturn', 'hingeReturn must be a boolean.'])
  if (!isAngle(angle)) problems.push(['hingeReturnAngle', 'hingeReturnAngle must be an angle from -180 to 180 degrees.'])
  if (!isGain(stiffness)) problems.push(['hingeStiffness', 'hingeStiffness must be a finite Rapier number at least 0.'])
  if (!isGain(damping)) problems.push(['hingeDamping', 'hingeDamping must be a finite Rapier number at least 0.'])
  if (!isAngle(angle) || !isGain(stiffness) || !isGain(damping)) return undefined
  if (withinLimits(angle, limits)) return { angle, stiffness, damping }
  problems.push(['hingeReturnAngle', 'hingeReturnAngle must be within the enabled hinge limits.'])
  return undefined
}

function frameOf(props: HingeProps, problems: HingeProblem[]): Pick<HingeParams, 'pivot' | 'axis' | 'target'> | null {
  const { hingePivot, hingeAxis, hingeTarget: target } = { ...HINGE_DEFAULTS, ...props }
  const pivot = vectorOf(hingePivot)
  const axis = unitAxis(hingeAxis)
  if (!pivot) problems.push(['hingePivot', 'hingePivot must be three finite Rapier numbers [x, y, z].'])
  if (!axis) problems.push(['hingeAxis', 'hingeAxis must be a nonzero vector of three finite Rapier numbers [x, y, z].'])
  if (!isTarget(target)) problems.push(['hingeTarget', 'hingeTarget must be a nonempty entity name, null, or omitted to attach to the world.'])
  return pivot && axis && isTarget(target) ? { pivot, axis, target: target ?? undefined } : null
}

/** Shared by the runtime and validate_project, on effective props, not on partial overrides. */
export function hingeConfig(props: HingeProps): HingeConfig {
  const { hingeEnabled: enabled = false } = props
  if (enabled === false) return { kind: 'off' }
  if (enabled !== true) return { kind: 'invalid', problems: [['hingeEnabled', 'hingeEnabled must be a boolean.']] }
  const problems: HingeProblem[] = []
  const frame = frameOf(props, problems)
  const limits = limitsOf(props, problems)
  const returning = returnOf(props, limits, problems)
  if (problems.length > 0 || !frame) return { kind: 'invalid', problems }
  return { kind: 'hinge', params: { ...frame, limits, returning } }
}

/** Entries share a scope only when they belong to the same prefab instance, including its root. */
interface HingeNamedEntity {
  name: string | undefined
  scope: object
}

/** Exact, unique local match first. An ambiguous match or a match to self never falls back. */
export function resolveHingeTarget<T extends HingeNamedEntity>(leaf: T, target: string, entities: readonly T[]) {
  const named = entities.filter((entry) => entry.name === target)
  const local = named.filter((entry) => entry.scope === leaf.scope)
  const [match, ...others] = local.length > 0 ? local : named
  if (!match) return { kind: 'missing' } as const
  if (others.length > 0) return { kind: 'ambiguous' } as const
  return match === leaf ? { kind: 'self' } as const : { kind: 'target', entry: match } as const
}
