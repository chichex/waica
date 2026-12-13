// Cameras: the scene camera in 2D and 3D, the orbit, Camera Effects and the camera's projection.
export { CAMERA_DEFAULTS, isCameraVelocityProvider, resolveSceneCamera, stepSceneCamera } from '../camera.js'
export type {
  SceneCameraJson,
  OrthographicSceneCameraJson,
  CameraLimitsJson,
  CameraVelocity,
  CameraVelocityProvider,
  ResolvedSceneCamera,
} from '../camera.js'
export { CameraEffects } from '../camera-effects.js'
export type {
  CameraEffectColor,
  CameraEffectHandle,
  CameraEffectsOptions,
  CameraEffectsState,
  FadeOptions,
  FlashOptions,
  ShakeOptions,
} from '../camera-effects.js'
export {
  isPerspectiveCameraJson,
  PERSPECTIVE_DEFAULTS,
  perspectiveCameraIssues,
  placePerspectiveCamera,
  resolvePerspectiveCamera,
} from '../scene-camera-3d.js'
export type {
  PerspectiveSceneCameraJson,
  ResolvedPerspectiveCamera,
  SceneFieldIssue,
  Vec3Json,
} from '../scene-camera-3d.js'
export { ORBIT_DEFAULTS, resolveOrbit } from '../scene-camera-orbit.js'
export type { OrbitCameraJson, ResolvedOrbit } from '../scene-camera-orbit.js'
export type { OrbitView } from '../orbit-camera.js'
export { isPerspectiveCamera, worldToNormalized } from '../camera-projection.js'
export type { GameCamera, NormalizedPoint, ViewCamera, WorldPoint } from '../camera-projection.js'
