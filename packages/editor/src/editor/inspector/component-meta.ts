import { Collider, heightmapConflicts, type ClipDef, type ColliderShape, type DirectionalAnimation, type ListItemSpec, type PrefabJson, type SceneComponentJson, type SceneEntityJson, type StateJson } from '@waica/engine'
import { isJsonObject } from '../../json-object'
import type { ArchetypeManifest } from '../../project/archetype'
import { missingDriver } from '../../project/chassis'
import { clipShortfall, missingClipNames } from '../../project/clip-contract'
import { classDefaults } from '../../project/component-defaults'
import { resolveComponents } from '../../scene/ops'
import { blendsOf } from './animator-blends-edit'

/** Raw AnimatedSprite props managed by the animation editor, not shown as rows. */
export const ANIMATION_KEYS = new Set([
  'clips',
  'cols',
  'rows',
  'cells',
  'extraSheets',
  'initialClip',
  'current',
  'gridOffsetX',
  'gridOffsetY',
  'spacingX',
  'spacingY',
  'cellWidth',
  'cellHeight',
])

export function clipsOf(comp: SceneComponentJson): Record<string, ClipDef> {
  return (comp.props?.clips as Record<string, ClipDef> | undefined) ?? {}
}

export function componentKeys(comp: SceneComponentJson, archetype: ArchetypeManifest): string[] {
  const Class = archetype.registry.components[comp.type]
  const declared = Object.keys(Class?.params ?? {})
  return [...new Set([...Object.keys(comp.props ?? {}), ...declared])]
}

/** Which of its size params each shape of a Collider reads (issue #466). */
const COLLIDER_SIZES: Readonly<Record<ColliderShape, readonly string[]>> = {
  box: ['size'],
  sphere: ['radius'],
  capsule: ['radius', 'height'],
  cylinder: ['radius', 'height'],
  mesh: [],
  hull: [],
}
const COLLIDER_SIZE_KEYS = new Set(Object.values(COLLIDER_SIZES).flat())

/** Only newly authored Collider sizes are bounded; numbers shown from a file stay as read. */
export function boundedComponentChange(type: string, key: string, onChange: (value: unknown) => void): (value: unknown) => void {
  if (type !== 'Collider' || (key !== 'radius' && key !== 'height')) return onChange
  const floor = Collider.params[key].min
  return (value) => {
    if (typeof value === 'number' && Number.isFinite(value)) onChange(Math.max(floor, value))
  }
}

const isColliderShape = (value: unknown): value is ColliderShape => typeof value === 'string' && Object.hasOwn(COLLIDER_SIZES, value)

/**
 * Whether `key` is a size that a Collider's shape, its own or an extra one,
 * does not read: it has no row, and its value stays for when the shape reads
 * it again. With a shape nobody knows, every size shows.
 */
function isUnreadSize(shape: unknown, key: string): boolean {
  return COLLIDER_SIZE_KEYS.has(key) && isColliderShape(shape) && !COLLIDER_SIZES[shape].includes(key)
}

/** `isUnreadSize` for the fields of a `kind: 'list'` param's items: only a Collider's extra shapes hide any, whatever another component calls its fields. */
export function isUnusedItemSize(item: ListItemSpec, shape: unknown, key: string): boolean {
  return item === Collider.params.shapes.item && isUnreadSize(shape, key)
}

/** What a Model that is a ground with heights reads (issue #498), and no other Model does. */
const GROUND_KEYS: ReadonlySet<string> = new Set(['heightmap', 'width', 'length', 'maxHeight', 'texture', 'texturePeriod'])

/**
 * Whether a Model's prop has no row: its copies (issue #482), thousands of
 * numbers that nobody edits by hand; the fields of a ground on a Model that is
 * not one; and, on a ground, the source and drawing options it excludes.
 */
function modelHasNoRow(props: SceneComponentJson['props'], key: string): boolean {
  if (key === 'copies' || key === 'groundMaterials') return true
  const isGround = props !== undefined && Object.hasOwn(props, 'heightmap')
  return isGround ? heightmapConflicts({ [key]: null }).length > 0 : GROUND_KEYS.has(key)
}

/**
 * Whether a prop of a component has no row: a size its Collider's shape does
 * not read, or what `modelHasNoRow` says of a Model's.
 */
export function hasNoRow({ type, props }: SceneComponentJson, key: string): boolean {
  if (type === 'Model') return modelHasNoRow(props, key)
  return type === 'Collider' && isUnreadSize(props?.shape ?? 'box', key)
}

/** Friendly component name for headers and pickers ("Motor", not "PlatformerMotor"). */
export function componentLabel(type: string, archetype: ArchetypeManifest): string {
  return archetype.registry.components[type]?.displayName ?? type
}

// Unset params show the class defaults (what the game actually runs), so
// their value AND type match reality — e.g. a boolean renders as a checkbox.
export function componentDefaults(
  comp: SceneComponentJson,
  archetype: ArchetypeManifest,
): Record<string, unknown> {
  return classDefaults(archetype.registry.components[comp.type], comp.type)
}

/** Behaviours present that implement onCollide — they need a hitbox to fire. */
export function touchBehaviourNames(
  comps: SceneComponentJson[],
  archetype: ArchetypeManifest,
): string[] {
  return comps
    .map((c) => c.type)
    .filter((t) => {
      const Class = archetype.registry.components[t] as
        | { prototype: Record<string, unknown> }
        | undefined
      return typeof Class?.prototype.onCollide === 'function'
    })
}

/**
 * Ref context for a multi-selection's clip pickers: the INTERSECTION of every
 * selected entity's own clip set, so a value picked here is valid on every
 * entity it gets written to — not just the first one. Entities with no
 * AnimatedSprite impose no constraint (mirrors availableRefTargets/
 * validate_project treating "no sibling AnimatedSprite" as unconstrained,
 * not as an empty set) and are excluded from the intersection rather than
 * collapsing it to nothing. Returns undefined — "no constraint available" —
 * only when NONE of the selected entities has an AnimatedSprite at all.
 */
export function intersectedClipComponents(
  entities: readonly SceneEntityJson[],
  prefabs: Record<string, PrefabJson>,
): SceneComponentJson[] | undefined {
  const clipSets = entities
    .map((entity) => resolveComponents(entity, prefabs).find((c) => c.type === 'AnimatedSprite'))
    .filter((animated): animated is SceneComponentJson => animated !== undefined)
    .map((animated) => new Set(Object.keys(clipsOf(animated))))
  if (clipSets.length === 0) return undefined
  const [first, ...rest] = clipSets as [Set<string>, ...Set<string>[]]
  const shared = [...first].filter((clip) => rest.every((set) => set.has(clip)))
  return [
    { type: 'AnimatedSprite', props: { clips: Object.fromEntries(shared.map((c) => [c, {}])) } },
  ]
}

/** Whether the entity's clips live in a glb (known or not yet read): it draws a Model that names a file (issue #166 CA-11); a primitive Model has no clips. */
export function clipsUnknown(components: readonly SceneComponentJson[]): boolean {
  return components.some((c) => c.type === 'Model' && typeof c.props?.src === 'string' && c.props.src !== '')
}

/** The `src` of the entity's Model; undefined without one. */
export function modelSrcOf(components: readonly SceneComponentJson[]): unknown {
  return components.find((c) => c.type === 'Model')?.props?.src
}

/** One entry of a `kind: 'models'` value: its file, the bone map it names (issue #449) and the name it gives the file's clip (issue #558), each as written and undefined for none. */
export interface ModelListEntry {
  readonly file: string
  readonly boneMap: unknown
  readonly as: unknown
}

/** The entries a `kind: 'models'` value lists, as the engine reads them: a value that is not a list has none, and what names no file is left out. */
export function modelEntriesOf(value: unknown): ModelListEntry[] {
  const entries: unknown[] = Array.isArray(value) ? value : []
  return entries.flatMap((entry) => {
    const { file, boneMap, as } = isJsonObject(entry) ? entry : { file: entry, boneMap: undefined, as: undefined }
    return typeof file === 'string' && file !== '' ? [{ file, boneMap, as }] : []
  })
}

/** The files whose clips the entity's Animator plays (issue #441): its Model's `src`, then its animation files, in order, each with the `as` of its entry. */
export function clipFilesOf(components: readonly SceneComponentJson[]): { readonly file: unknown; readonly as: unknown }[] {
  const animator = components.find((c) => c.type === 'Animator')
  return [{ file: modelSrcOf(components), as: undefined }, ...modelEntriesOf(animator?.props?.animationFiles)]
}

/** The names of the entity's Animator blends (issue 205), the ones the Blends section shows: clips its states and its initial clip may name. */
function animatorBlendNames(components: readonly SceneComponentJson[]): string[] {
  return Object.keys(blendsOf(components.find((c) => c.type === 'Animator')?.props?.blends))
}

/** The names `play` accepts: the glbs' clips, then the blends a clip of theirs does not shadow (the clip plays). */
export function playableClips(glbClips: readonly string[], components: readonly SceneComponentJson[]): string[] {
  return [...new Set([...glbClips, ...animatorBlendNames(components)])]
}

/**
 * The clip names a machine's states can be checked against: beside a Model
 * that names a file, its glb's and its animation files' (`modelClips`, issue
 * #173 CA-7, issue #441) and its Animator's blends, or null while the glbs'
 * are unknown (unreadable or still reading); otherwise the sprite's.
 */
export function knownClips(
  appearance: SceneComponentJson | null,
  components: readonly SceneComponentJson[],
  modelClips: readonly string[] | null,
): readonly string[] | null {
  if (clipsUnknown(components)) return modelClips && playableClips(modelClips, components)
  return appearance ? Object.keys(clipsOf(appearance)) : []
}

/**
 * Clips the character's states expect but its sprite is missing, as an
 * inline warning. Each StateMachine state plays the clip of its own name
 * (or its `clip` override) on enter, resolved by facing under the
 * archetype's directional contract: a clip drawn for some facings is missing
 * the directional clips of the others (`walk-n`, issue #202). Nothing beside
 * a Model that names a file: its clips are the glb's, which the state list
 * checks on its own (`knownClips`, from the glb read in the editor).
 */
export function characterClipsWarning(
  appearance: SceneComponentJson,
  components: SceneComponentJson[],
  animation?: DirectionalAnimation,
): string | undefined {
  if (clipsUnknown(components)) return undefined
  const machine = components.find((c) => c.type === 'StateMachine')
  const states = (machine?.props?.states ?? {}) as Record<string, StateJson | undefined>
  const clips = Object.keys(clipsOf(appearance))
  const missing = Object.entries(states)
    .filter(([name]) => name !== '*')
    .flatMap(([name, state]) => {
      const clip = state?.clip ?? name
      return missingClipNames(clip, clipShortfall(clips, clip, animation))
    })
  return missing.length ? `missing clips: ${[...new Set(missing)].join(', ')}` : undefined
}

/**
 * Inline warning when the role's driver component is missing: without it
 * every state's update early-returns and the character just stands there
 * in Play. Roles install their driver themselves, so this only fires on
 * hand-edited JSON — an anomaly detector, not assembly instructions.
 */
export function driverWarning(
  components: SceneComponentJson[],
  archetype: ArchetypeManifest,
): string | undefined {
  const missing = missingDriver(components)
  if (!missing) return undefined
  return `this character won't move in Play: its "${missing.role}" states drive the ${componentLabel(missing.driver, archetype)} behaviour, which it doesn't have — add it with "+ behaviour" below`
}
