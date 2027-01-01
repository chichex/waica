import type { ClipTracks } from './animation-files-validation.js'
import type { ProjectArtFiles } from './art-files.js'
import type { ArchetypeManifest, ComponentClass, GltfNode, ParamSpec, PrefabJson, RagdollJoint, SceneEntityJson, SceneSpace } from '@waica/engine'
import type { ProjectModelRoot } from './root-motion-validation.js'
import type { TextureRefs } from './texture-reference-validation.js'

/** A scene entity as validation reads it: the name and the rest of the shape are unchecked JSON. */
export type LooseSceneEntity = Omit<Partial<SceneEntityJson>, 'name'> & { name?: unknown }

export type FindingSeverity = 'error' | 'warning' | 'info'

export type FindingCode =
  | 'unknown-component'
  | 'broken-prefab-ref'
  | 'override-key-not-in-prefab'
  | 'missing-clip'
  | 'missing-direction'
  | 'clip-end-on-looping-clip'
  | 'animator-without-model'
  | 'animation-clip-name-ignored'
  | 'animation-clip-shadowed'
  | 'animation-file-missing-bones'
  | 'animation-file-skeleton-mismatch'
  | 'invalid-animation-file'
  | 'missing-bone-map'
  | 'bone-map-duplicate-bone'
  | 'bone-map-unknown-bone'
  | 'blend-name-collides-with-clip'
  | 'blend-thresholds-not-increasing'
  | 'blend-points-out-of-order'
  | 'blend-point-one-shot'
  | 'blend-clip-override-ignored'
  | 'invalid-blend'
  | 'invalid-clip-fade'
  | 'invalid-layer'
  | 'missing-layer-bone'
  | 'invalid-root-motion'
  | 'root-motion-without-skeleton'
  | 'root-motion-without-root-track'
  | 'invalid-root-turn'
  | 'root-turn-without-skeleton'
  | 'root-turn-without-root-track'
  | 'invalid-in-place'
  | 'in-place-ignored'
  | 'in-place-without-skeleton'
  | 'in-place-without-root-track'
  | 'missing-sound'
  | 'missing-texture'
  | 'texture-16-bit'
  | 'dangling-transition-target'
  | 'unreachable-state'
  | 'no-state-code'
  | 'input-action-unbound'
  | 'undeclared-stat'
  | 'unknown-ui-piece'
  | 'camera-follow-unknown-entity'
  | 'unknown-scene-transition-target'
  | 'scene-transition-missing-interactable'
  | 'door-interact-never-opens'
  | 'shooter-without-projectile'
  | 'projectile-without-hitbox'
  | 'spawner-loop'
  | 'unparseable-json'
  | 'component-load-failed'
  | 'component-load-unsupported'
  | 'duplicate-component'
  | 'invalid-update-constraint'
  | 'component-update-cycle'
  | 'invalid-collision-layer'
  | 'invalid-collision-mask'
  | 'duplicate-collision-mask-entry'
  | 'invalid-scene-render'
  | 'invalid-scene-simulation'
  | 'invalid-collider-param'
  | 'invalid-rigid-body-param'
  | 'invalid-ragdoll'
  | 'rigid-body-without-collider'
  | 'character-motor-without-body'
  | 'mover-without-body'
  | 'navigation-limits-without-multi-floor'
  | 'invalid-character-motor-param'
  | 'invalid-checkpoint-param'
  | 'invalid-solid-param'
  | 'invalid-tilemap-param'
  | 'tilemap-transform-ignored'
  | 'invalid-platformer-motor-param'
  | 'invalid-moving-platform-param'
  | 'invalid-spawner-param'
  | 'invalid-light-param'
  | 'invalid-sun-param'
  | 'invalid-spot-param'
  | 'invalid-shadow-param'
  | 'invalid-scene-camera'
  | 'invalid-entity-transform'
  | 'component-space-mismatch'
  | 'missing-model'
  | 'unsupported-model-extension'
  | 'model-shape-ignored'
  | 'invalid-heightmap-param'
  | 'invalid-heightmap-image'
  | 'invalid-weight-map-image'
  | 'invalid-model-copies'
  | 'skinned-model-copies'
  | 'invalid-model-versions'
  | 'animated-model-versions'
  | 'model-versions-ignored'
  | 'invalid-model-wind'
  | 'invalid-model-matte'
  | 'gltf-external-resource'
  | 'invalid-desktop-config'
  | 'unknown-achievement-id'
  | 'missing-parent'
  | 'ambiguous-parent'
  | 'parent-cycle'
  | 'unknown-bone'
  | 'ambiguous-bone'
  | 'bone-without-parent'
  | 'parented-rigid-body'
  | 'invalid-prefab-child'
  | 'duplicate-child-name'
  | 'archetype-package-undeclared'

/** Where a component is judged: the file and carrier findings cite, and the space its entity plays in. */
export interface ComponentSite {
  readonly file: string
  /** The prefab ref or the scene entity's name. */
  readonly ref: string
  /** A scene entity's scene's space; a prefab's archetype's (ADR 0052). */
  readonly space: SceneSpace
}

export interface ValidationFinding {
  severity: FindingSeverity
  code: FindingCode
  message: string
  file: string
  ref?: string
}

export interface ComponentMetadata {
  Class: ComponentClass
  params: Record<string, ParamSpec>
  defaults: Record<string, unknown>
  sourceFile?: string
}

/** Everything validate_project knows about the Project while it checks its files. */
export interface ValidationContext {
  findings: ValidationFinding[]
  manifest: ArchetypeManifest
  knownComponents: Set<string>
  projectComponents: Set<string>
  componentMetadata: Map<string, ComponentMetadata>
  componentRegistry: Record<string, ComponentClass>
  reportedClassConstraints: Set<string>
  prefabRefs: Set<string>
  /** Every parseable prefab of the Project, by ref: what a Shooter's shots are made of. */
  prefabs: ReadonlyMap<string, PrefabJson>
  declaredStats: Set<string>
  stateFiles: Set<string>
  roleStateSources: Map<string, string[]>
  /** The states of every role definition `@waica/behaviors` exports, by export name — see behaviorRoleStates. */
  behaviorRoles: ReadonlyMap<string, ReadonlySet<string>>
  bindings: Record<string, string[]>
  soundRefs: ReadonlySet<string>
  /** The files of src/art, split by what the build bundles — see projectArtFiles. */
  artFiles: ProjectArtFiles
  /** What a texture param may validly name — see projectTextureRefs. */
  textureRefs: TextureRefs
  /** Ground images named by effective components, checked once per use (relief or weights) after traversal. */
  heightmaps?: { reference: string; file: string; ref: string; kind: 'heightmap' | 'weight map' }[]
  /** Every uri a `kind: 'model'` param (Model.src, or a field of a `kind: 'list'` one's items), or an entry of a `kind: 'models'` one, may validly name — see projectModelRefs. */
  modelRefs: ReadonlySet<string>
  /** The glTF extensions each readable model file under src/art requires and the engine does not support, by its project path, and of the archetype's own, by uri. */
  modelUnsupportedExtensions: ReadonlyMap<string, readonly string[]>
  /** The clip names of every readable model file under src/art, by its project path, and of the archetype's own, by uri — see projectModelClips. */
  modelClips: ReadonlyMap<string, readonly string[]>
  /** The node trees of the same model files' scenes, by the same keys — see projectModelNodes. */
  modelNodes: ReadonlyMap<string, readonly GltfNode[]>
  /** The bones among them, by the same keys, empty for a file with no skeleton — see projectModelBones. */
  modelBones: ReadonlyMap<string, ReadonlySet<string>>
  /** Joint identities in the skins of each model's effective scene. */
  modelJoints: ReadonlyMap<string, readonly RagdollJoint<number>[]>
  /** The root bone of the same model files and the clips that move it, by the same keys — see projectModelRootMotion. */
  modelRootMotion: ReadonlyMap<string, ProjectModelRoot>
  /** What each clip of the same model files moves, by the same keys and then by clip name — see projectModelTracks. */
  modelTracks: ReadonlyMap<string, ReadonlyMap<string, ClipTracks>>
  /** `boneMaps` of src/game.json as it is there, unchecked: an animation file's entry names one of them (issue #449). */
  boneMaps: unknown
  uiPieces: ReadonlySet<string>
  /** The stock Anchored Pieces, plus pieces a component names through a `ref: 'ui'` param. */
  anchoredPieces: Set<string>
}

export function add(
  context: Pick<ValidationContext, 'findings'>,
  severity: FindingSeverity,
  code: FindingCode,
  message: string,
  file: string,
  ref?: string,
): void {
  context.findings.push({ severity, code, message, file, ...(ref ? { ref } : {}) })
}
