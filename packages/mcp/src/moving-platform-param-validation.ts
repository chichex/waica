import { MovingPlatform } from '@waica/behaviors'
import type { SceneSpace } from '@waica/engine'
import { objectRecord } from './component-metadata.js'
import { specProblems, toFindings } from './physics-param-validation.js'
import type { ValidationFinding } from './validation-context.js'

interface PlatformSite {
  file: string
  ref: string
  space?: SceneSpace
}

const shown = (value: unknown): string => JSON.stringify(value) ?? String(value)

function hasArity(value: unknown, dimensions: number): boolean {
  const validPoint = (point: unknown): boolean => {
    if (!Array.isArray(point) || point.length !== dimensions) return false
    const coordinates: readonly unknown[] = point
    return Array.from(coordinates).every((axis) => typeof axis === 'number' && Number.isFinite(axis))
  }
  if (!Array.isArray(value) || value.length === 0) return false
  const points: readonly unknown[] = value
  return Array.from(points).every(validPoint)
}

function pathProblem(path: unknown, space: SceneSpace | undefined): string | null {
  if (space !== '3d' && hasArity(path, 2)) return null
  if (space !== '2d' && hasArity(path, 3)) return null
  const point = space === '2d' ? '[x, y] point' : space === '3d' ? '[x, y, z] point' : 'point ([x, y] or [x, y, z], with the same arity throughout)'
  return `path must be a list of at least one ${point} of finite numbers; got ${shown(path)}.`
}

const findingsAt = ({ file, ref }: PlatformSite) => ({ code: 'invalid-moving-platform-param', component: 'MovingPlatform', file, ref }) as const

/** Prefabs admit either arity; inline and overridden paths are checked in the scene's space. */
export function movingPlatformParamFindings(props: unknown, site: PlatformSite): ValidationFinding[] {
  const record = objectRecord(props)
  const problem = Object.hasOwn(record, 'path') ? pathProblem(record.path, site.space) : null
  const problems: Array<[string, string]> = problem === null ? [] : [['path', problem]]
  problems.push(...specProblems(MovingPlatform, record, ['path', 'loop']))
  if (Object.hasOwn(record, 'loop') && typeof record.loop !== 'boolean') {
    problems.push(['loop', `loop must be true or false; got ${shown(record.loop)}.`])
  }
  return toFindings(problems, findingsAt(site))
}

/** An untouched inherited path: only report faults introduced by the scene's dimension. */
export function inheritedPlatformPathFindings(props: unknown, override: unknown, site: PlatformSite): ValidationFinding[] {
  const record = objectRecord(props)
  if (!Object.hasOwn(record, 'path') || Object.hasOwn(objectRecord(override), 'path') || pathProblem(record.path, undefined) !== null) return []
  const problem = pathProblem(record.path, site.space)
  return problem === null ? [] : toFindings([['path', problem]], findingsAt(site))
}
