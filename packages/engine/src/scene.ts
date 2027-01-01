import { rememberAssetUri } from './assets/asset-names.js'
import { boneMapOf, type BoneMap } from './assets/glb-document.js'
import type { SceneCameraJson } from './camera.js'
import type { Component, ComponentClass } from './component.js'
import { Model } from './components/model.js'
import { hasHeightmap } from './model-heightmap.js'
import type { Entity } from './entity.js'
import { applyTransformJson, type PositionJson, type TransformJson } from './entity-transform.js'
import type { Game } from './game.js'
import { markPrefabChild, resolvePrefabChildren, type ChildOverridesJson, type PrefabChildJson } from './prefab-children.js'
import { prefabChildHierarchy, sceneHierarchy, sceneSpawnOrder } from './scene-hierarchy.js'
import { replaceScene } from './scene-replacement.js'
export { prefabChildHierarchy, sceneHierarchy, sceneSpawnOrder } from './scene-hierarchy.js'
export type { SceneHierarchy, SceneHierarchyIssue, SceneHierarchyIssueCode, SceneNestingJson } from './scene-hierarchy.js'
import type { SceneSimulationJson } from './scene-simulation.js'
import type { SceneSpace } from './scene-space.js'

/**
 * Waica's scene format: declarative, git-friendly data, editable by the
 * visual editor. The scene is the source of truth; the Game is its live
 * projection.
 */
export interface SceneComponentJson {
  type: string
  props?: Record<string, unknown>
}

export interface SceneEntityJson extends TransformJson {
  name: string
  /**
   * The name of the entity of the same scene this one hangs from (ADR 0050);
   * its position, rotation and scale are then in that entity's frame.
   */
  parent?: string
  /** With `parent`, a bone of the parent's Model to hang from (3D scenes). */
  bone?: string
  /** Prefab ref like "characters/slime", resolved against SceneRegistry.prefabs. */
  prefab?: string
  /** Per-component prop overrides on top of the prefab: componentType -> propName -> value. */
  overrides?: Record<string, Record<string, unknown>>
  /**
   * The same, for the prefab's children (ADR 0061): child name ->
   * componentType -> propName -> value, on top of that child's own props.
   */
  childOverrides?: ChildOverridesJson
  components?: SceneComponentJson[]
  /** Editor-only grouping label; spawning ignores it. */
  folder?: string
}

/** A reusable entity template: a typed bag of components a scene can reference. */
export interface PrefabJson {
  waicaPrefab: 1
  type: 'character' | 'object' | 'tile'
  /** The components of its root: the entity a scene entry or `game.spawnPrefab` names. */
  components: SceneComponentJson[]
  /**
   * Entities it holds under its root (ADR 0061), a flat list like a scene's:
   * each one hangs from the child its `parent` names, or from the root, and
   * spawns, and goes, with every instance.
   */
  children?: PrefabChildJson[]
}

/**
 * A 3D scene's fog (issue #476, ADR 0075): what the scene draws fades into `color`, a `#rrggbb` one or, left out, the
 * scene's background color. A linear one, the default, starts `near` world units from the camera and is full at `far`
 * (20 and 100 when absent); an exponential one thickens from the camera on by its `density`, 0..1 (0.02 when absent).
 */
export type SceneFogJson =
  | { kind?: 'linear'; color?: string; near?: number; far?: number }
  | { kind: 'exponential'; color?: string; density?: number }

/**
 * A 3D scene's sky (issue #481, ADR 0077): what shows where nothing is drawn. It comes from `image`, an equirectangular
 * image of the project, or from `faces`, the six images of a cube map, square and of the same size, in this order: +x,
 * -x, +y, -y, +z, -z. `rotation` turns it around the vertical axis, in degrees (0 when absent), and `intensity`, from 0
 * to 4, makes it brighter or darker (1 when absent). The scene's background color shows until its images arrive.
 */
export interface SceneSkyJson {
  image?: string
  faces?: string[]
  rotation?: number
  intensity?: number
}

/**
 * The scene's lighting (issue #78, ADR 0026). Declaring it — or spawning a
 * Light — draws the scene lit; absent, the scene is drawn exactly as unlit.
 */
export interface SceneLightingJson {
  /** Where no light reaches. Absent fields: `#ffffff` and 1, the art as drawn. */
  ambient?: { color?: string; intensity?: number }
  /**
   * Light and reflections from the surroundings, a 3D option (issue #447): `image` is an equirectangular image of the
   * project, or the neutral indoor environment without one, and `intensity` goes from 0 to 4 (1 when absent).
   */
  environment?: { image?: string; intensity?: number }
  /** The fog what is far fades into, a 3D option. */
  fog?: SceneFogJson
  /** The sky behind everything, a 3D option. The Environment Light is apart: neither turns the other on. */
  sky?: SceneSkyJson
}

/** The scene's Post Effects, each off unless declared (issue #78). */
export interface ScenePostJson {
  /** Darkens the frame's edges: `intensity` 0..1 at the corners, starting at `radius` 0..1 from the centre. */
  vignette?: { intensity: number; radius: number }
  /** A `#rrggbb` tint multiplier, and contrast and saturation from 0 to 2 (1 leaves the frame unchanged). */
  colorGrade?: { tint?: string; contrast?: number; saturation?: number }
  /**
   * High dynamic range, a 3D option: true keeps light brighter than white in the frame and rolls it off with ACES
   * tone mapping instead of clipping it. Fixed when the scene loads.
   */
  hdr?: boolean
  /**
   * Bloom, a 3D option that needs `hdr: true`: light brighter than `threshold` spreads a soft halo around it. The
   * threshold is linear light, from 0, and 1 is white; `intensity` 0..4 is how bright the halo is and `radius` 0..1
   * how far it spreads. Absent fields: threshold 1, intensity 0.5 and radius 0.5.
   */
  bloom?: { intensity?: number; radius?: number; threshold?: number }
  /**
   * Ambient occlusion, a 3D option: the Ambient Light gets darker in corners and where objects touch, and no other
   * light does. `intensity` 0..2 is how much and `radius` 0..10 how far around a point, in world units, an object
   * counts. Absent fields: intensity 1 and radius 0.5.
   */
  ambientOcclusion?: { intensity?: number; radius?: number }
  /** 3D only. Omit the positive world-unit focus distance to follow the camera's aim. The radius is 0..12 internal pixels (default 6). */
  depthOfField?: { focusDistance?: number; maxRadius?: number }
  /** Multiplies the frame's light, from 0 (none) to 8, before the color grade: 1 leaves it unchanged, 2 doubles it. */
  exposure?: number
  /** Brightens the midtones above 1 and darkens them below it, from 0 to 4, leaving black and white in place. */
  gamma?: number
}

export type ShadowQuality = 'off' | 'low' | 'medium' | 'high'
export type ShadowFilter = 'soft' | 'fast'

/** Scene-wide 3D shadow policy; defaults to Medium, Soft, 40 world units and no limit of lights. */
export interface SceneShadowsJson {
  quality?: ShadowQuality
  /** Soft reads each shadow map five times. Fast reads it once and ignores per-light `shadowRadius`. */
  filter?: ShadowFilter
  maxDistance?: number
  /**
   * How many PointLights and SpotLights cast a shadow at once, a whole number from 0 to 4 (ADR 0067): the ones that
   * matter most to what the camera looks at. The others still light the scene, and the Sun always casts and never counts.
   */
  maxLights?: number
}

/** Scene-wide render options (v3). */
export interface SceneRenderJson {
  /**
   * `'2d'` (the default) or `'3d'` (ADR 0027). A 3D scene makes `z` a world
   * axis under a perspective camera with a depth buffer; there is no layer
   * band, y-sort, isometric projection, sprite batch or light-map in it.
   */
  space?: SceneSpace
  /** Ambient Light; with it (or any Light) the scene is lit (ADR 0026). A 3D scene's Environment Light, fog and sky too. */
  lighting?: SceneLightingJson
  /** 3D shadow policy, independent of Ambient Light. */
  shadows?: SceneShadowsJson
  /** The Post Effects; any of them but the ambient occlusion makes the frame render through a render target. */
  post?: ScenePostJson
  /**
   * 'y' orders same-layer sprites by their render-space Y — lower Y renders
   * in front (top-down depth). Absent: spawn order breaks same-layer ties.
   */
  sort?: 'y'
  /** Logical positions are projected to the fixed 2:1 render lattice. */
  projection?: 'isometric'
  /**
   * Sprite Batches (ADR 0024). Absent or true: sprites that share art —
   * same texture (an AnimatedSprite's current sheet), pixel-art filtering and
   * shape — and sit next to each other in draw order are drawn together in
   * one call, each one an instance with its own placement, color and frame;
   * what is drawn in front of what never changes. false: one mesh, one
   * material and one draw call per sprite, the pre-batching path — set it to
   * rule batching out of a visual difference or while debugging draw order.
   */
  batch?: boolean
  /**
   * Pixel-perfect drawing (ADR 0040). true: the camera is drawn from whole
   * pixels of the frame — one pixel of the fixed `resolution`, or of the
   * drawing buffer without one — while its simulated position (follow,
   * lookahead, smoothing, limits) stays smooth; under a fixed resolution the
   * frame is drawn at that resolution and scaled to the canvas by the largest
   * whole number that fits, the rest letterboxed. Absent or false: drawn as
   * always. A 2D option.
   */
  pixelPerfect?: boolean
}

export interface SceneJson {
  waicaScene: 1 | 2 | 3
  /** The scene's built-in camera (v3); absent = the host keeps control. */
  camera?: SceneCameraJson
  /** Draw-order policy (v3); absent = layer bands with spawn-order ties. */
  render?: SceneRenderJson
  /** The physics world's settings (v3, 3D scenes only): gravity. Absent = earth gravity. */
  simulation?: SceneSimulationJson
  entities: SceneEntityJson[]
  /** UI pieces (src/ui/*.html) mounted visible when the scene loads. */
  ui?: string[]
  /**
   * Editor-only folder registry: keeps empty folders alive and ordered.
   * Folders group entities in the editor's explorer; the runtime ignores them.
   */
  folders?: string[]
}

/** Which components exist and how to resolve archetype assets (waica:*). */
export interface SceneRegistry {
  components: Record<string, ComponentClass>
  /**
   * Resolves asset URIs — "waica:dog" registry keys or project paths like
   * "src/art/hero.png" — to loadable URLs. MUST return unknown strings
   * unchanged: every string prop goes through it.
   */
  resolveAsset?: (uri: string) => string
  /** Prefab definitions keyed by ref ("characters/slime"). */
  prefabs?: Record<string, PrefabJson>
  /** UI piece sources keyed by name ("coin-counter" → its HTML). */
  ui?: Record<string, string>
  /** The project's bone maps by name (`boneMaps` in src/game.json), for the animation files made for another skeleton (issue #449). */
  boneMaps?: Record<string, BoneMap>
}

/**
 * Own-property lookup. Scene JSON is data — a component or prefab named
 * "constructor" or "toString" must read as missing, not as whatever sits
 * on Object.prototype.
 */
export function registryEntry<T>(
  record: Record<string, T> | undefined,
  key: string,
): T | undefined {
  if (!record || !Object.prototype.hasOwnProperty.call(record, key)) return undefined
  return record[key]
}

/**
 * Runs every string prop through the registry's asset resolver (if any),
 * recursing into arrays and plain objects — nested textures (e.g. an
 * AnimatedSprite's extraSheets) resolve like top-level ones. Safe because
 * resolvers return unknown strings unchanged. The bone map a `{ file, boneMap }`
 * entry names (issue #449) becomes its content; a name the registry does not
 * have stays, for the Animator to report.
 */
export function resolveProps(
  props: Record<string, unknown> | undefined,
  registry: SceneRegistry,
): Record<string, unknown> {
  if (!props) return {}
  const resolve = registry.resolveAsset ?? ((uri: string) => uri)
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return rememberAssetUri(resolve(value), value)
    if (Array.isArray(value)) return value.map(walk)
    if (value && typeof value === 'object' && value.constructor === Object) {
      const out: Record<string, unknown> = {}
      for (const [key, entry] of Object.entries(value)) out[key] = walk(entry)
      const boneMap = typeof out.file === 'string' ? boneMapOf(out.boneMap, registry.boneMaps) : undefined
      return boneMap ? { ...out, boneMap } : out
    }
    return value
  }
  return walk(props) as Record<string, unknown>
}

/**
 * Expands an entity's prefab (with its overrides) into the final component
 * list: prefab components first, inline extras appended after. Pure — inputs
 * are never mutated; merged components are fresh objects.
 */
export function resolveEntityComponents(
  entity: SceneEntityJson,
  prefabs?: Record<string, PrefabJson>,
): SceneComponentJson[] {
  const inline = entity.components ?? []
  if (!entity.prefab) return inline
  const prefab = registryEntry(prefabs, entity.prefab)
  if (!prefab) {
    console.warn(`[waica] unknown prefab in scene: "${entity.prefab}" (${entity.name})`)
    return inline
  }
  const fromPrefab = prefab.components.map((comp) => ({
    type: comp.type,
    props: { ...comp.props, ...entity.overrides?.[comp.type] },
  }))
  return [...fromPrefab, ...inline]
}

/**
 * Every member Component declares, checked against the class by `satisfies`:
 * adding a member without listing it here fails to compile.
 */
const COMPONENT_MEMBERS = {
  entity: true,
  game: true,
  inspectState: true,
  saveState: true,
  restoreState: true,
  onReady: true,
  onUpdate: true,
  onFrame: true,
  onProjectionChange: true,
  onCollide: true,
  modifyDamage: true,
  onContact: true,
  onBodyContact: true,
  onInteract: true,
  onDestroy: true,
} satisfies Record<keyof Component, true>

/**
 * Scene props set none of Component's own members, so as far as the type
 * system is concerned they are a Partial<Component> (their other keys are the
 * subclass's public props, which Entity.add assigns).
 */
function isComponentProps(props: Record<string, unknown>): props is Record<string, unknown> & Partial<Component> {
  return Object.keys(props).every((key) => !Object.hasOwn(COMPONENT_MEMBERS, key))
}

/** Scene JSON props with any Component member dropped and reported. */
export function sceneProps(props: Record<string, unknown>, type: string, entityName: string): Partial<Component> {
  const dropped = Object.keys(props).filter((key) => Object.hasOwn(COMPONENT_MEMBERS, key))
  const kept = Object.fromEntries(Object.entries(props).filter(([key]) => !dropped.includes(key)))
  if (dropped.length > 0) {
    console.warn(
      `[waica] component "${type}" on "${entityName}" ignores scene props that name Component members: ${dropped.join(', ')}`,
    )
  }
  return isComponentProps(kept) ? kept : {}
}

/** Spawns a scene entity (or a prefab's child) with its declared transform, hanging from `parent` when one is given: its transform is then its local one. */
function placeSceneEntity(game: Game, json: SceneEntityJson | PrefabChildJson, parent: Entity | null | undefined): Entity {
  const entity = game.spawn(json.name)
  applyTransformJson(entity, json)
  if (parent) entity.attach(parent, { keep: 'local', ...(json.bone ? { bone: json.bone } : {}) })
  return entity
}

/** Keep the ground's authored asset references; its loader resolves them. */
function authoredGroundProps(Class: ComponentClass, props: SceneComponentJson['props']): SceneComponentJson['props'] {
  return Class === Model && props && Object.hasOwn(props, 'heightmap') ? props : undefined
}

/** A misplaced group must never reach the recursive asset resolver. */
function propsWithoutMisplacedMaterials(Class: ComponentClass, props: SceneComponentJson['props'], name: string): SceneComponentJson['props'] {
  if (Class !== Model || !props || !Object.hasOwn(props, 'groundMaterials')) return props
  console.warn(`[waica] "${name}": groundMaterials requires a Model with a heightmap`)
  return Object.fromEntries(Object.entries(props).filter(([key]) => key !== 'groundMaterials'))
}

/** Adds a scene entity's components (its prefab's, then its own) to a spawned entity. */
function addSceneComponents(entity: Entity, json: SceneEntityJson, registry: SceneRegistry): Entity {
  const components = resolveEntityComponents(json, registry.prefabs)
  for (const comp of components) {
    const Class = registryEntry(registry.components, comp.type)
    if (!Class) {
      console.warn(`[waica] unknown component in scene: "${comp.type}" (${json.name})`)
      continue
    }
    // The registry now carries project-owned classes, i.e. arbitrary user
    // code. A throwing constructor or onReady costs that one component —
    // never the rest of the scene, and never the editor hosting it.
    try {
      const ground = authoredGroundProps(Class, comp.props)
      if (ground && entity.components.some(hasHeightmap)) continue
      const props = ground ?? resolveProps(propsWithoutMisplacedMaterials(Class, comp.props, json.name), registry)
      entity.add(Class, sceneProps(props, comp.type, json.name))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[waica] component "${comp.type}" failed on "${json.name}": ${message}`)
    }
  }
  return entity
}

/**
 * Spawns the children an instance's prefab holds (ADR 0061) under its root,
 * as a scene spawns its entities: each one after what it hangs from, attached
 * before its components are added, with the instance's child overrides. A
 * parent no child is named, or a cycle, warns and hangs that child from the root.
 */
function spawnPrefabChildren(root: Entity, json: SceneEntityJson, registry: SceneRegistry): void {
  // Most prefabs hold no children, and some spawn every few steps (a Shooter's shots): they cost nothing more here.
  const prefab = json.prefab ? registryEntry(registry.prefabs, json.prefab) : undefined
  if (!prefab || !Array.isArray(prefab.children) || prefab.children.length === 0) return
  const { game } = root
  const children = resolvePrefabChildren(json, registry.prefabs)
  const { parents, issues } = prefabChildHierarchy(children)
  warnOncePerPrefab(prefab, json.prefab, issues)
  const spawned: Entity[] = []
  for (const index of sceneSpawnOrder(parents)) {
    const child = children[index]
    const parentIndex = parents[index]
    if (!child) continue
    const entity = placeSceneEntity(game, child, parentIndex == null ? root : spawned[parentIndex])
    markPrefabChild(entity, root)
    // A child holds its own components: a `prefab` a file gives it is no prefab of its own (validate_project reports it).
    spawned[index] = addSceneComponents(entity, { name: child.name, components: child.components ?? [] }, registry)
  }
}

/** The prefabs whose children's nesting was already warned about: a Spawner's every spawn would warn again. */
const warnedPrefabs = new WeakSet<PrefabJson>()

/** Warns what cannot be followed of a prefab's children's nesting, once per prefab for as long as its JSON lives. */
function warnOncePerPrefab(prefab: PrefabJson, ref: string | undefined, issues: readonly { message: string }[]): void {
  if (issues.length === 0 || warnedPrefabs.has(prefab)) return
  warnedPrefabs.add(prefab)
  for (const issue of issues) console.warn(`[waica] Prefab "${ref ?? ''}": ${issue.message}`)
}

/** Completes a placed scene entry: its components, then whatever its prefab holds under it (ADR 0061). */
function completeSceneEntry(entity: Entity, json: SceneEntityJson, registry: SceneRegistry): Entity {
  addSceneComponents(entity, json, registry)
  spawnPrefabChildren(entity, json, registry)
  return entity
}

/**
 * Instantiates a scene entity into the game, with the children its prefab
 * holds (ADR 0061). With a `parent`, it hangs from the live entity of that
 * name (ADR 0050): its declared transform is its local one, and it is attached
 * before its components are added, so they see it where it hangs.
 */
export function spawnFromJson(game: Game, json: SceneEntityJson, registry: SceneRegistry): Entity {
  return completeSceneEntry(placeSceneEntity(game, json, liveParent(game, json)), json, registry)
}

/** The live entity a spawned scene entry names as its parent (the first of that name); a name no entity has warns, as `loadScene` does. */
function liveParent(game: Game, json: SceneEntityJson): Entity | null {
  if (!json.parent) return null
  const parent = game.find(json.parent)
  if (!parent) console.warn(`[waica] Entity "${json.name}" hangs from "${json.parent}", which no live entity is named; it spawns as a root.`)
  return parent ?? null
}

export interface SpawnPrefabOptions {
  name?: string
  position?: PositionJson
  /** The entity it hangs from (ADR 0050): `position` is then in its frame, or its `bone`'s. */
  parent?: Entity
  /** With `parent`, a bone of the parent's Model to hang from. */
  bone?: string
}

/** `game.spawnPrefab`: a registered prefab, with the children it holds (ADR 0061), named after it unless `options.name` says otherwise. */
export function spawnPrefabEntity(game: Game, prefab: string, options: SpawnPrefabOptions): Entity | null {
  const registry = game.registry
  if (!registry) {
    console.warn(`[waica] cannot spawn prefab before loadScene: "${prefab}"`)
    return null
  }
  if (!registryEntry(registry.prefabs, prefab)) {
    console.warn(`[waica] unknown runtime prefab: "${prefab}"`)
    return null
  }
  const base = prefab.slice(prefab.lastIndexOf('/') + 1) || 'Entity'
  const name = options.name ?? base.charAt(0).toUpperCase() + base.slice(1)
  const json: SceneEntityJson = { name, prefab, ...(options.position ? { position: options.position } : {}), ...(options.bone ? { bone: options.bone } : {}) }
  return completeSceneEntry(placeSceneEntity(game, json, options.parent), json, registry)
}

/** The render block with its environment's image resolved as a component's texture is; a block without one comes back as it is. */
function resolveRenderImage(render: SceneRenderJson | undefined, registry: SceneRegistry): SceneRenderJson | undefined {
  const environment = render?.lighting?.environment
  const image: unknown = environment?.image
  if (!registry.resolveAsset || typeof image !== 'string' || image === '') return render
  return { ...render, lighting: { ...render?.lighting, environment: { ...environment, image: registry.resolveAsset(image) } } }
}

/**
 * Loads a full scene into the game, replacing whatever scene is already
 * live (Game.unloadScene() first) — see ADR 0011. A Game shows one scene
 * at a time. What both scenes show stays on the GPU (issue #410). What only
 * the old one showed is freed once the new one has drawn and run 60 Simulation
 * Steps, which a paused game does not run, or before that by an unloadScene()
 * or by a load over a scene that has drawn. The shader programs of a 3D scene
 * wait for one replacement more (ADR 0080), and its glb files stay until the
 * Game is disposed. Its Environment Light and its sky are freed as soon as the
 * new scene has its entities, unless both scenes use the same images.
 *
 * If the load throws, what waited for the new scene to draw is freed before the
 * error goes on; the shader programs of the scene it was replacing are not.
 */
export function loadScene(game: Game, scene: SceneJson, registry: SceneRegistry): void {
  game.shadows.validateScene(scene, registry)
  replaceScene(game, () => enterScene(game, scene, registry))
}

/** Makes `scene` the live one of a Game that has none. */
function enterScene(game: Game, scene: SceneJson, registry: SceneRegistry): void {
  game.registry = registry
  game.setSceneRender(resolveRenderImage(scene.render, registry))
  game.setSceneSimulation(scene.simulation)
  // A perspective camera is adopted first, so components see it from their first onReady.
  const adoptsBeforeSpawns = game.space === '3d'
  if (adoptsBeforeSpawns) game.setSceneCamera(scene.camera)
  spawnSceneEntities(game, scene.entities, registry)
  // Only now: an entity of this scene may show an image of the old environment or sky.
  game.surroundings3d.endReplacement()
  // After the spawns, with a follow target: the orthographic camera starts centered on it, an orbit camera on its orbit.
  if (adoptsBeforeSpawns) game.placeSceneCamera()
  else game.setSceneCamera(scene.camera)
  if (registry.ui) game.ui.defineAll(registry.ui)
  // Scene-scoped: Game.unloadScene() unmounts these along with the entities.
  for (const name of scene.ui ?? []) game.ui.show(name, { scope: 'scene' })
}

/**
 * Spawns a scene's entities in its order, each child after its parent and
 * attached to it (ADR 0050), then each instance's prefab children (ADR 0061).
 * The scene's own entries come first, so `game.find` gives an entry before
 * any prefab's child that shares its name. A parent the scene does not have,
 * or a cycle of parents, warns and leaves the entity a root.
 */
function spawnSceneEntities(game: Game, entities: readonly SceneEntityJson[], registry: SceneRegistry): void {
  const { parents, issues } = sceneHierarchy(entities)
  for (const issue of issues) console.warn(`[waica] ${issue.message}`)
  const spawned: Entity[] = []
  const order = sceneSpawnOrder(parents)
  for (const index of order) {
    const json = entities[index]
    const parentIndex = parents[index]
    if (json) spawned[index] = addSceneComponents(placeSceneEntity(game, json, parentIndex == null ? null : spawned[parentIndex]), json, registry)
  }
  for (const index of order) {
    const json = entities[index]
    const entity = spawned[index]
    if (json && entity) spawnPrefabChildren(entity, json, registry)
  }
}
