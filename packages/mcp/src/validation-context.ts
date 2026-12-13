import type { ProjectArtFiles } from './art-files.js'
import type { ArchetypeManifest, ComponentClass, ParamSpec, SceneEntityJson } from '@waica/engine'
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
  | 'blend-name-collides-with-clip'
  | 'blend-thresholds-not-increasing'
  | 'blend-points-out-of-order'
  | 'blend-point-one-shot'
  | 'blend-clip-override-ignored'
  | 'invalid-blend'
  | 'invalid-clip-fade'
  | 'missing-sound'
  | 'missing-texture'
  | 'dangling-transition-target'
  | 'unreachable-state'
  | 'no-state-code'
  | 'input-action-unbound'
  | 'undeclared-stat'
  | 'unknown-ui-piece'
  | 'camera-follow-unknown-entity'
  | 'unknown-scene-transition-target'
  | 'scene-transition-missing-interactable'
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
  | 'rigid-body-without-collider'
  | 'character-motor-without-body'
  | 'mover-without-body'
  | 'invalid-character-motor-param'
  | 'invalid-checkpoint-param'
  | 'invalid-solid-param'
  | 'invalid-tilemap-param'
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
  | 'model-shape-ignored'
  | 'gltf-external-resource'
  | 'invalid-desktop-config'
  | 'unknown-achievement-id'
  | 'missing-parent'
  | 'ambiguous-parent'
  | 'parent-cycle'
  | 'unknown-bone'
  | 'bone-without-parent'
  | 'parented-rigid-body'
  | 'invalid-prefab-child'
  | 'duplicate-child-name'
  | 'archetype-package-undeclared'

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
  /** Every uri a `kind: 'model'` param (Model.src) may validly name — see projectModelRefs. */
  modelRefs: ReadonlySet<string>
  /** The clip names of every readable model file under src/art, by its project path, and of the archetype's own, by uri — see projectModelClips. */
  modelClips: ReadonlyMap<string, readonly string[]>
  /** The node names of the same model files, as three keeps them, by the same keys — see projectModelNodes. */
  modelNodes: ReadonlyMap<string, readonly string[]>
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
