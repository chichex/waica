import type { DirectionalAnimation } from './animation/directional.js'
import { authoringDefaults } from './authoring-defaults.js'
import { prefabChildrenOf } from './prefab-children.js'
import type { InputBindings } from './input.js'
import type { PrefabJson, SceneComponentJson, SceneEntityJson, SceneJson, SceneRegistry } from './scene.js'
import type { SceneSpace } from './scene-space.js'
import type { ArchetypeBundle } from './state/hooks.js'

/** One entity template exposed in an archetype's editor palette. */
export interface EntityTemplate {
  label: string
  icon: string
  category: PrefabJson['type']
  /** Builds the JSON for a new instance (no position; the editor sets it). */
  make: () => SceneEntityJson
}

/** One stock-art file shipped by an archetype package. */
export interface ArchetypeArt {
  /** File name under the archetype's assets/ and a demo project's src/art/. */
  file: string
  /** Registry URI resolved by the archetype at runtime. */
  uri: string
  /** What kind of asset this is — a sprite sheet or texture, a sound file, or a glTF model. */
  kind: 'image' | 'sound' | 'model'
}

export { ARCHETYPE_FORMAT, archetypeManifestEntry, archetypeManifestProblems, isArchetypePackageName } from './archetype-format.js'

/** The conventional contract exported by every archetype package. */
export interface ArchetypeManifest {
  /** The manifest format it is written in (`ARCHETYPE_FORMAT`, ADR 0051). */
  waicaArchetype: 1
  id: string
  label: string
  /** The space every scene of the archetype draws in (ADR 0027): its demo, its blank start and any extra scene. */
  space: SceneSpace
  scene: SceneJson
  /**
   * Additional demo scenes beyond `scene` (its name is always "main"),
   * keyed by name — the isometric archetype's second demo scene (CA-13).
   * `start:blank` never emits these; `start:demo` emits one file per entry
   * alongside `scene`.
   */
  extraScenes?: Readonly<Record<string, SceneJson>>
  blankScene: SceneJson
  registry: SceneRegistry
  palette: EntityTemplate[]
  prefabs: Record<string, PrefabJson>
  art: ArchetypeArt[]
  entityIcons: Readonly<Record<string, string>>
  bindings: Readonly<InputBindings>
  actionLabels: Readonly<Record<string, string>>
  bundle: ArchetypeBundle
  /**
   * Directional animation contract, for genres where characters face around:
   * the single source the runtime installs (`installDirectionalAnimation`)
   * and `validate_project` and the editor check characters against.
   */
  animation?: DirectionalAnimation
  /**
   * The archetype's own looping music bed, as a "waica:" registry uri —
   * absent for archetypes that ship no music (G8). A host starts it itself
   * (`game.audio.play(manifest.music, { channel: 'music', loop: true, scope:
   * 'session' })`) when present; `installArchetype(bundle)` runs before
   * `new Game(...)` exists, so the bundle has no `game` to call, and this
   * field is what tells the host what to ask for instead.
   */
  music?: string
}

/** What a scene takes from its archetype: prefab refs, UI piece names and art file names, each in the archetype's order. */
export interface SceneArchetypeNeeds {
  prefabs: string[]
  ui: string[]
  art: string[]
}

/** The UI piece one `ref: 'ui'` param of `component` names: its prop, or its class's default; null for none. */
function namedPiece(component: SceneComponentJson, key: string, defaults: Readonly<Record<string, unknown>>): string | null {
  const value = component.props?.[key] ?? defaults[key]
  return typeof value === 'string' && value ? value : null
}

/** The UI pieces the `ref: 'ui'` params of `components` name (a Health's `healthBar`, a HUD's `piece`). */
function uiPiecesNamed(components: readonly SceneComponentJson[], registry: SceneRegistry): Set<string> {
  const names = new Set<string>()
  for (const component of components) {
    const Class = registry.components[component.type]
    const keys = Object.entries(Class?.params ?? {}).flatMap(([key, spec]) => (spec.ref === 'ui' ? [key] : []))
    if (!Class || keys.length === 0) continue
    const defaults = authoringDefaults(Class)
    for (const key of keys) {
      const piece = namedPiece(component, key, defaults)
      if (piece) names.add(piece)
    }
  }
  return names
}

/**
 * What `scene` uses from `archetype` (issue #181 CA-29): the prefabs its
 * entities spawn, the UI pieces it lists or its components name (the
 * `ref: 'ui'` params of the prefabs' and inline components), and the art those prefabs or the
 * scene refer to by uri — what a project needs as files to run the scene
 * without the archetype's own catalogs (a blank start of an archetype whose
 * blank scene is not empty). Names the archetype does not have are left out.
 */
export function sceneArchetypeNeeds(
  archetype: Pick<ArchetypeManifest, 'prefabs' | 'art' | 'registry'>,
  scene: SceneJson,
): SceneArchetypeNeeds {
  const spawned = new Set(scene.entities.flatMap((entity) => (entity.prefab ? [entity.prefab] : [])))
  const prefabs = Object.keys(archetype.prefabs).filter((ref) => spawned.has(ref))
  const prefabComponents = (prefab: PrefabJson | undefined) => [...(prefab?.components ?? []), ...prefabChildrenOf(prefab).flatMap((child) => child.components ?? [])]
  const components = [...prefabs.flatMap((ref) => prefabComponents(archetype.prefabs[ref])), ...scene.entities.flatMap((entity) => entity.components ?? [])]
  const listed = new Set([...(scene.ui ?? []), ...uiPiecesNamed(components, archetype.registry)])
  const ui = Object.keys(archetype.registry.ui ?? {}).filter((name) => listed.has(name))
  const text = JSON.stringify([scene, prefabs.map((ref) => archetype.prefabs[ref])])
  const art = archetype.art.filter((row) => text.includes(JSON.stringify(row.uri))).map((row) => row.file)
  return { prefabs, ui, art }
}

/** Browser manifest enriched with URLs produced by an asset-aware bundler. */
export interface BrowserArchetypeManifest extends ArchetypeManifest {
  artUrls: Readonly<Record<string, string>>
}

type AssertArchetypeManifest<T extends ArchetypeManifest> = T

// Type-only fixture: checked by tsc and erased completely from the engine dist.
type _ArchetypeManifestTypeFixture = AssertArchetypeManifest<{
  waicaArchetype: 1
  id: 'fixture'
  space: '2d'
  label: 'Fixture'
  scene: { waicaScene: 3; entities: [] }
  blankScene: { waicaScene: 3; entities: [] }
  registry: { components: {} }
  palette: []
  prefabs: {}
  art: []
  entityIcons: {}
  bindings: {}
  actionLabels: {}
  bundle: { roles: {} }
}>

// Same fixture with the optional directional animation contract declared.
type _ArchetypeManifestWithAnimationTypeFixture = AssertArchetypeManifest<{
  waicaArchetype: 1
  id: 'fixture'
  space: '2d'
  label: 'Fixture'
  scene: { waicaScene: 3; entities: [] }
  blankScene: { waicaScene: 3; entities: [] }
  registry: { components: {} }
  palette: []
  prefabs: {}
  art: []
  entityIcons: {}
  bindings: {}
  actionLabels: {}
  bundle: { roles: {} }
  animation: {
    directions: ['n', 's', 'e', 'w']
    fallbacks: { w: { dir: 'e'; flip: true } }
    contract: { required: ['idle']; fallbacks: {} }
  }
}>
