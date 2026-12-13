// What the 3D edit view adds on the Prefab Stage (issue #297, ADR 0052): a key
// light while the prefab brings no light of its own, and a first framing of
// the prefab once its Model has a size. Both belong to the editor, not to the
// stage's scene: the key light is no entity, so no icon, helper or click
// reaches it, and it never shows anywhere but on the stage.
import { Model, PointLight, SpotLight, Sun, THREE, type Entity, type Game } from '@waica/engine'
import type { EditorCamera } from './editor-camera'
import { prefabGroup } from './prefab-groups'
import { entityBounds3d } from './viewport-3d-overlays'
import type { EditView3dHost } from './viewport-3d-view'

/** The stage's key light: warm, from above, in front and to the right of the origin, where the stage camera starts. */
export const STAGE_KEY_LIGHT = { direction: [-0.4, -1, -0.6] as const, color: 0xfff2dd, intensity: 2.2 }
export const STAGE_KEY_LIGHT_NAME = 'waica:editor-stage-light'

/** True when a live entity of the stage carries a light: the prefab lights the stage itself. */
export function bringsOwnLight(game: Game): boolean {
  return game.entities.some(
    (entity) => entity.alive && entity.components.some((component) => component instanceof Sun || component instanceof PointLight || component instanceof SpotLight),
  )
}

/** True while a Model of `entity` has no mesh yet: its file is loading (or failed), so its size is unknown. */
const modelPending = (entity: Entity): boolean =>
  entity.components.some((component) => component instanceof Model) && new THREE.Box3().setFromObject(entity.node).isEmpty()

/**
 * The world bounds of what the stage shows (the scene's entities: the prefab,
 * with the children it holds, ADR 0061), or null while there is none or a
 * Model of it is still loading.
 */
export function stageSubjectBounds(game: Game, names: readonly string[]): THREE.Box3 | null {
  const entities = names.flatMap((name) => game.find(name) ?? []).flatMap((entity) => prefabGroup(game, entity))
  if (entities.length === 0 || entities.some(modelPending)) return null
  return entities.reduce((box, entity) => box.union(entityBounds3d(entity)), new THREE.Box3())
}

/** The key light, added to the Game's scene with its target; hidden until the first sync. */
function createKeyLight(game: Game): THREE.DirectionalLight {
  const { direction, color, intensity } = STAGE_KEY_LIGHT
  const light = new THREE.DirectionalLight(color, intensity)
  light.name = STAGE_KEY_LIGHT_NAME
  light.position.set(...direction).negate().normalize()
  light.target.name = `${STAGE_KEY_LIGHT_NAME}-target`
  light.visible = false
  // The target joins the scene too, or three never updates its world matrix.
  game.scene.add(light, light.target)
  return light
}

export type StageAids3d = ReturnType<typeof createStageAids3d>

export function createStageAids3d(game: Game, editor: EditorCamera, host: EditView3dHost) {
  const light = createKeyLight(game)
  /** Set once the prefab was framed, or the stage already had a pose (navigated, or framed before a rebuild). */
  let framed = false
  return {
    /** Once per frame: the key light on unless the prefab brings a light, and the prefab framed the first time it has a size. */
    sync(active: boolean): void {
      light.visible = active && !bringsOwnLight(game)
      if (!active || framed) return
      // A pose the stage settled at (a drag, a step, an earlier framing) wins over framing.
      if (host.pose.current.has(host.live.current.scenePath ?? null)) {
        framed = true
        return
      }
      const bounds = stageSubjectBounds(game, host.live.current.scene.entities.map((entity) => entity.name))
      if (!bounds) return
      editor.frame(bounds)
      framed = true
    },
    dispose(): void {
      light.removeFromParent()
      light.target.removeFromParent()
      light.dispose()
    },
  }
}
