// Lights, shadows and Post Effects, and the scene render block that sets them (ADR 0026).
export { Light } from '../components/light.js'
export { Sun } from '../components/sun.js'
export { PointLight } from '../components/point-light.js'
export { SpotLight } from '../components/spot-light.js'
export { GameLighting } from '../scene-lighting.js'
export { GameShadows } from '../game-shadows.js'
export { fitSunShadowReceiver, sunShadowReceiver } from '../sun-shadow-camera.js'
export type { AmbientLightInput, EnvironmentLightInput, FogInput, SkyInput } from '../scene-lighting.js'
export { GamePost } from '../post-effects.js'
export { DEPTH_OF_FIELD_DEFAULTS, DEPTH_OF_FIELD_MAX_RADIUS } from '../depth-of-field-options.js'
export type { DepthOfFieldEffect } from '../depth-of-field-options.js'
export { lightFalloff, lightMapValue, lightVisibility } from '../light-field.js'
export type { LightField, OccluderGrid, Rgb } from '../light-field.js'
export { AMBIENT_OCCLUSION_DEFAULTS, BLOOM_DEFAULTS, FOG_DEFAULTS, sceneRenderIssues } from '../scene-render-options.js'
export {
  assertShadowMapCapacity, normalizeShadowBoolean, normalizeShadowOverride,
  resolveLightShadow, resolveSceneShadows, sceneShadowIssues, shadowComponentIssues,
  MAX_SHADOW_LIGHTS, SHADOW_DEFAULTS, SHADOW_MAP_SIZES, SHADOW_OVERRIDE_PARAMS, SHADOW_QUALITIES,
} from '../scene-shadows.js'
export type {
  LightShadowOverrides, ResolvedLightShadow, ResolvedSceneShadows, ShadowLightKind, ShadowOverrideName,
} from '../scene-shadows.js'
export type {
  AmbientLight, AmbientOcclusionEffect, BloomEffect, ColorGradeEffect, CubeMapSky, EnvironmentLight, EquirectangularSky,
  ExponentialFog, FogKind, LinearFog, PostEffectsState, SceneFog, SceneSky, VignetteEffect,
} from '../scene-render-options.js'
export type { SceneRenderIssue } from '../scene-render-fields.js'
