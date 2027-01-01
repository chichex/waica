// Scenes and prefabs: loading, spawning, the hierarchy and the scene's space.
export { loadScene, spawnFromJson, resolveEntityComponents, mergePrefabComponentProps, resolveProps, sceneHierarchy, sceneSpawnOrder, prefabChildHierarchy } from '../scene.js'
export type {
  SceneJson, SceneEntityJson, SceneComponentJson, SceneRegistry, SceneRenderJson,
  SceneFogJson, SceneLightingJson, ScenePostJson, SceneShadowsJson, SceneSkyJson, ShadowFilter, ShadowQuality, PrefabJson, SceneHierarchy, SceneHierarchyIssue,
} from '../scene.js'
// A prefab's children (ADR 0061).
export { prefabChildrenOf, prefabInstanceRoot, resolvePrefabChildren } from '../prefab-children.js'
export type { ChildOverridesJson, PrefabChildJson, PrefabInstanceJson } from '../prefab-children.js'
export type { SpawnPrefabOptions } from '../scene.js'
export {
  componentSpaceMismatch,
  componentSpaceOf,
  entityTransformIssues,
  resolveRenderPolicy,
  resolveSceneSpace,
  SCENE_SPACES,
  sceneSpaceIssues,
} from '../scene-space.js'
export type { SceneSpace, SpaceMarked } from '../scene-space.js'
