import type { ComponentClass, ComponentSpace } from './component.js'
import { isFiniteNumber, perspectiveCameraIssues, shown, type SceneFieldIssue } from './scene-camera-3d.js'

/**
 * A scene's space (ADR 0027): `'2d'` is the engine's orthographic world,
 * where `z` is draw order; `'3d'` makes `z` a world axis under a perspective
 * camera and a real depth buffer. A scene declares it as `render.space`.
 */
export type SceneSpace = '2d' | '3d'

export const SCENE_SPACES: readonly SceneSpace[] = ['2d', '3d']

/** The scene's space: 3d only when `render.space` says exactly so. */
export function resolveSceneSpace(render: unknown): SceneSpace {
  return recordOf(render).space === '3d' ? '3d' : '2d'
}

/**
 * What a scene's render block makes of the draw-order options at runtime. A
 * 3D scene has no y-sort, isometric projection or pixel-perfect frame
 * whatever the block says (`validate_project` reports them); a 2D scene
 * reads them as always.
 */
export function resolveRenderPolicy(render: unknown): {
  space: SceneSpace
  sort: 'y' | null
  projection: 'isometric' | null
  pixelPerfect: boolean
} {
  const block = recordOf(render)
  const space = resolveSceneSpace(block)
  const flat = space === '2d'
  return {
    space,
    sort: flat && block.sort === 'y' ? 'y' : null,
    projection: flat && block.projection === 'isometric' ? 'isometric' : null,
    pixelPerfect: flat && block.pixelPerfect === true,
  }
}

/**
 * What a component class says about the space it belongs to: its `static
 * space` marker, or nothing. Only that slice of `ComponentClass`, so the
 * abstract `Component` and a class the caller builds by hand qualify too.
 */
export type SpaceMarked = Pick<ComponentClass, 'space'>

/** The space a component class belongs to; a class that declares none is `'both'`. */
export function componentSpaceOf(Class: SpaceMarked): ComponentSpace {
  return Class.space ?? 'both'
}

/**
 * True when a component of this class does not belong in a scene of this
 * space: a `'2d'` component in 3d, a `'3d'` one in 2d. Reads the class's
 * `static space` marker, so engine, behavior and project-owned components
 * answer the same way. A class the caller does not know (undefined) is
 * space-neutral.
 */
export function componentSpaceMismatch(space: SceneSpace, Class: SpaceMarked | undefined): boolean {
  if (Class === undefined) return false
  const own = componentSpaceOf(Class)
  return own !== 'both' && own !== space
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : {}
}

/** Fields of `render` that only mean something in a 2D scene. */
const TWO_D_RENDER_FIELDS = ['sort', 'projection', 'batch', 'pixelPerfect'] as const

/** Fields of `render.post` that only mean something in a 3D scene. */
const THREE_D_POST_FIELDS = ['hdr', 'bloom', 'ambientOcclusion', 'depthOfField'] as const

/** Fields of `render.lighting` that only mean something in a 3D scene (issues #447, #476 and #481). */
const THREE_D_LIGHTING_FIELDS = ['environment', 'fog', 'sky'] as const

/** The Post Effects the scene's space rules out, and in 3d a bloom without the high dynamic range it reads. */
function postSpaceIssues(space: SceneSpace, post: Record<string, unknown>, issues: SceneFieldIssue[]): void {
  if (space === '2d') {
    for (const field of THREE_D_POST_FIELDS) {
      if (post[field] === undefined) continue
      issues.push({ field: `render.post.${field}`, message: `render.post.${field} is a 3D option and has no meaning in a 2d scene.` })
    }
  } else if (post.bloom !== undefined && post.hdr !== true) {
    issues.push({ field: 'render.post.bloom', message: 'render.post.bloom needs render.post.hdr: true; without it there is no light above white to spread.' })
  }
}

function lightingSpaceIssues(space: SceneSpace, lighting: Record<string, unknown>, issues: SceneFieldIssue[]): void {
  if (space !== '2d') return
  for (const name of THREE_D_LIGHTING_FIELDS) {
    if (lighting[name] === undefined) continue
    const field = `render.lighting.${name}`
    issues.push({ field, message: `${field} is a 3D option and has no meaning in a 2d scene.` })
  }
}

function cameraKindIssue(space: SceneSpace, camera: unknown, issues: SceneFieldIssue[]): void {
  if (camera === undefined || camera === null) return
  const kind = recordOf(camera).kind
  if (kind !== undefined && kind !== 'orthographic' && kind !== 'perspective') {
    issues.push({ field: 'camera.kind', message: `camera.kind must be 'orthographic' or 'perspective'; got ${shown(kind)}.` })
    return
  }
  if (space === '2d' && kind === 'perspective') {
    issues.push({ field: 'camera.kind', message: `A perspective camera needs render.space '3d'; this scene is 2d.` })
  }
  if (space === '3d' && kind !== 'perspective') {
    issues.push({ field: 'camera.kind', message: `A 3d scene needs a perspective camera (kind: 'perspective'); got an orthographic one.` })
  }
}

/**
 * Every invalid field of a scene's `render.space`, its camera block and the
 * render options a 3d scene cannot use: a space outside `'2d' | '3d'`, a
 * camera that does not match the space, a perspective camera out of range,
 * `render.sort`, `render.projection`, `render.batch` or
 * `render.pixelPerfect` under 3d, `render.post.hdr`, `render.post.bloom`,
 * `render.post.ambientOcclusion`, `render.lighting.environment`,
 * `render.lighting.fog` or `render.lighting.sky` under 2d, and a
 * `render.post.bloom` without `hdr: true` under 3d. Other render fields are
 * `sceneRenderIssues`'s.
 */
export function sceneSpaceIssues(render: unknown, camera: unknown): SceneFieldIssue[] {
  const block = recordOf(render)
  const issues: SceneFieldIssue[] = []
  if (block.space !== undefined && block.space !== '2d' && block.space !== '3d') {
    issues.push({ field: 'render.space', message: `render.space must be '2d' or '3d'; got ${shown(block.space)}.` })
  }
  const space = resolveSceneSpace(block)
  cameraKindIssue(space, camera, issues)
  issues.push(...perspectiveCameraIssues(camera))
  if (space === '3d') {
    for (const field of TWO_D_RENDER_FIELDS) {
      if (block[field] === undefined) continue
      issues.push({ field: `render.${field}`, message: `render.${field} is a 2D option and has no meaning in a 3d scene.` })
    }
  }
  postSpaceIssues(space, recordOf(block.post), issues)
  lightingSpaceIssues(space, recordOf(block.lighting), issues)
  return issues
}

/** The shape one transform field must have: its name and the lengths of tuple it accepts. */
interface TupleField {
  field: string
  lengths: readonly number[]
}

function tupleIssue(issues: SceneFieldIssue[], { field, lengths }: TupleField, value: unknown): void {
  if (value === undefined) return
  if (Array.isArray(value) && lengths.includes(value.length) && value.every(isFiniteNumber)) return
  const need = lengths.join(' or ')
  issues.push({ field, message: `${field} must be ${need} finite numbers; got ${JSON.stringify(value)}.` })
}

/**
 * An entity's `position` (2 or 3 finite numbers), `rotation` (degrees) and
 * `scale` (3 finite numbers each) that are anything else.
 */
export function entityTransformIssues(entity: unknown): SceneFieldIssue[] {
  const json = recordOf(entity)
  const issues: SceneFieldIssue[] = []
  tupleIssue(issues, { field: 'position', lengths: [2, 3] }, json.position)
  tupleIssue(issues, { field: 'rotation', lengths: [3] }, json.rotation)
  tupleIssue(issues, { field: 'scale', lengths: [3] }, json.scale)
  return issues
}
