// What the 3D Prefab Stage adds to the edit view (ADR 0052): first framing, a
// key light while the prefab brings none of its own, and shadow-catching ground.
// The light and ground are not entities: they are neither authored nor picked.
import { Model, PointLight, SpotLight, Sun, THREE, fitSunShadowReceiver, resolveLightShadow, sunShadowReceiver, type Entity, type Game } from '@waica/engine'
import type { EditorCamera } from './editor-camera'
import { prefabGroup } from './prefab-groups'
import { entityBounds3d } from './viewport-3d-overlays'
import type { EditView3dHost } from './viewport-3d-view'

/** The stage's key light: warm, from above, in front and to the right of the origin, where the stage camera starts. */
export const STAGE_KEY_LIGHT = { direction: [-0.4, -1, -0.6] as const, color: 0xfff2dd, intensity: 2.2 }
export const STAGE_KEY_LIGHT_NAME = 'waica:editor-stage-light'
export const STAGE_GROUND_NAME = 'waica:editor-stage-ground'
/** The view slice reaches beyond the orbit target, past the back of a framed subject. */
const STAGE_VIEW_MARGIN = 1.5

type StageLight = Sun | PointLight | SpotLight
type LightDirection = readonly [number, number, number]

/** Lights the prefab brings, including those on its children. */
function prefabLights(game: Game): StageLight[] {
  return game.entities.filter((entity) => entity.alive).flatMap((entity) =>
    entity.components.filter((component) => component instanceof Sun || component instanceof PointLight || component instanceof SpotLight),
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
  const entities = names.flatMap((name) => game.find(name) ?? []).flatMap((entity) => prefabGroup(entity))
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

function createStageGround(game: Game) {
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShadowNodeMaterial({ depthWrite: false }))
  ground.name = STAGE_GROUND_NAME
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  ground.renderOrder = -1 // Blend the shadow over the grid, before ordinary transparent objects.
  game.scene.add(ground)
  return ground
}

function groundDisk(center: THREE.Vector3, radius: number): THREE.Sphere | null {
  return [center.x, center.z, radius].every(Number.isFinite) ? new THREE.Sphere(center, radius) : null
}

function projectOntoGround(view: THREE.Sphere, [x, y, z]: LightDirection): THREE.Sphere | null {
  if (y === 0) return null // Parallel rays do not project a raised subject onto y = 0.
  const center = new THREE.Vector3(view.center.x - view.center.y * (x / y), 0, view.center.z - view.center.y * (z / y))
  const radius = view.radius * Math.hypot(1, x / y, z / y)
  return groundDisk(center, radius)
}

/** Intersect a bound on the light's shadow reach with y = 0. A SpotLight's range is axial, not radial. */
function localShadowGround(light: PointLight | SpotLight, maxDistance: number): THREE.Sphere | null {
  const center = light.light?.getWorldPosition(new THREE.Vector3())
  if (!center) return null
  const reach = light instanceof SpotLight ? maxDistance / Math.cos(THREE.MathUtils.degToRad(light.angle)) : maxDistance
  const height = Math.abs(center.y)
  if (height >= reach) return null
  const radius = Math.sqrt((reach - height) * (reach + height))
  return groundDisk(center.setY(0), radius)
}

/** Cover the view and where the stage's lights can reach the ground, without changing authored shadow maps. */
function stageReceiver(editor: EditorCamera, game: Game, lights: readonly StageLight[]): THREE.Sphere | null {
  const { camera, controls } = editor
  camera.updateWorldMatrix(true, false)
  const distance = camera.position.distanceTo(controls.target)
  const view = sunShadowReceiver(camera, distance * STAGE_VIEW_MARGIN)
  if (!view) return null
  const receiver = view.clone()
  const keyProjection = lights.length === 0 ? projectOntoGround(view, STAGE_KEY_LIGHT.direction) : null
  if (keyProjection) receiver.union(keyProjection)
  for (const light of lights) {
    const settings = game.shadows.resolve(light)
    if (!settings.enabled) continue
    const footprint = light instanceof Sun ? projectOntoGround(view, light.direction) : localShadowGround(light, settings.maxDistance)
    if (footprint) receiver.union(footprint)
  }
  return [receiver.center.x, receiver.center.y, receiver.center.z, 2 * receiver.radius].every(Number.isFinite) ? receiver : null
}

function fitKeyShadow(game: Game, light: THREE.DirectionalLight, receiver: THREE.Sphere): boolean {
  const settings = resolveLightShadow('sun', game.shadows.policy, {})
  try {
    game.shadows.assertCapacity(settings)
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
  if (!fitSunShadowReceiver({ light, settings, direction: STAGE_KEY_LIGHT.direction }, receiver)) return false
  const { bias, normalBias, radius } = settings
  Object.assign(light.shadow, { bias, normalBias, radius })
  return true
}

function setKeyShadow(light: THREE.DirectionalLight, cast: boolean): void {
  if (light.castShadow && !cast) {
    light.dispose()
    light.shadow.map = null
    // Return to the original non-shadowing light, not the last fitted position.
    light.position.set(...STAGE_KEY_LIGHT.direction).negate().normalize()
    light.target.position.set(0, 0, 0)
  }
  light.castShadow = cast
}

function firstStageFraming(game: Game, editor: EditorCamera, host: EditView3dHost): () => void {
  let framed = false
  return () => {
    // A pose the stage settled at (a drag, a step, an earlier framing) wins over framing.
    if (framed || host.pose.current.has(host.live.current.scenePath ?? null)) return
    const bounds = stageSubjectBounds(game, host.live.current.scene.entities.map((entity) => entity.name))
    if (!bounds) return
    editor.frame(bounds)
    framed = true
  }
}

export type StageAids3d = ReturnType<typeof createStageAids3d>

export function createStageAids3d(game: Game, editor: EditorCamera, host: EditView3dHost) {
  const light = createKeyLight(game)
  const ground = createStageGround(game)
  const frame = firstStageFraming(game, editor, host)
  return {
    sync(): void {
      frame()
      const lights = prefabLights(game)
      light.visible = lights.length === 0
      const receiver = host.live.current.stageGround !== false ? stageReceiver(editor, game, lights) : null
      ground.visible = receiver !== null
      if (receiver) {
        const diameter = 2 * receiver.radius
        ground.position.set(receiver.center.x, 0, receiver.center.z)
        ground.scale.set(diameter, diameter, 1)
      }
      setKeyShadow(light, receiver !== null && light.visible && fitKeyShadow(game, light, receiver))
    },
    dispose(): void {
      ground.removeFromParent()
      ground.geometry.dispose()
      ground.material.dispose()
      light.removeFromParent()
      light.target.removeFromParent()
      light.dispose()
    },
  }
}
