// Scenes and prefabs: loading, spawning, the hierarchy and the scene's space.
export { loadScene, spawnFromJson, resolveEntityComponents, resolveProps, sceneHierarchy, sceneSpawnOrder } from '../scene.js'
export type {
  SceneJson, SceneEntityJson, SceneComponentJson, SceneRegistry, SceneRenderJson,
  SceneLightingJson, ScenePostJson, SceneShadowsJson, ShadowQuality, PrefabJson, SceneHierarchy, SceneHierarchyIssue,
} from '../scene.js'
export type { SpawnPrefabOptions } from '../scene.js'
export {
  componentSpaceMismatch,
  componentSpaceOf,
  entityTransformIssues,
  resolveSceneSpace,
  SCENE_SPACES,
  sceneSpaceIssues,
} from '../scene-space.js'
export type { SceneSpace, SpaceMarked } from '../scene-space.js'
