// The Prefab Stage's scene (issue #297, ADR 0052): the one-entity scene the
// editor builds to show a prefab alone, in its archetype's space. A 2D
// archetype's prefab stands at the origin of a 2D scene, as it always did; a
// 3D archetype's stands at the origin of a 3D scene that the stage lights
// with a dim ambient and looks at from a three-quarter view, so its Model,
// collider, lights and Animator are seen as an instance in a 3D scene shows them.
import type { PerspectiveSceneCameraJson, SceneJson, SceneLightingJson, SceneSpace } from '@waica/engine'

/**
 * The stage's Ambient Light: dim and a little cool, so the stage's key light
 * (or the prefab's own lights) shapes the Model instead of flattening it.
 */
export const STAGE_AMBIENT: NonNullable<SceneLightingJson['ambient']> = { color: '#c8d4ff', intensity: 0.6 }

/**
 * Where the Editor Camera starts on a 3D stage: in front and to the right of
 * the origin, a little above a standing character's middle, looking at it.
 * The stage frames the prefab from this direction once its Model has a size.
 */
export const STAGE_CAMERA: PerspectiveSceneCameraJson = { kind: 'perspective', position: [2.5, 2, 4.5], target: [0, 0.9, 0], fov: 50 }

/** The scene the stage shows `ref` in: the prefab alone at the origin, named `name`, in `space`. */
export function prefabStageScene(ref: string, name: string, space: SceneSpace): SceneJson {
  if (space === '2d') return { waicaScene: 2, entities: [{ name, prefab: ref, position: [0, 0] }] }
  return {
    waicaScene: 3,
    render: { space: '3d', lighting: { ambient: { ...STAGE_AMBIENT } } },
    camera: { ...STAGE_CAMERA },
    entities: [{ name, prefab: ref, position: [0, 0, 0] }],
  }
}
