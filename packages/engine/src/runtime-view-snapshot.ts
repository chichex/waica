import * as THREE from 'three/webgpu'
import { isPerspectiveCamera } from './camera-projection.js'
import type { Game } from './game.js'
import type { OrbitView } from './orbit-camera.js'
import type { Vec3Json } from './scene-camera-3d.js'

/**
 * The view the scene is drawn from (issue #154 CA-16), beside the Camera
 * Effects `camera`: the orthographic camera's centre and visible height, or
 * the perspective camera's pose. Always reflects the live camera.
 */
export type RuntimeSnapshotView = OrthographicView | PerspectiveView | (PerspectiveView & OrbitView)

/**
 * The orthographic camera's simulated centre and visible height; a
 * pixel-perfect scene (ADR 0040) adds `drawn`, the centre the next frame is
 * drawn from — shaken, then on whole frame pixels — so `'drawn' in view`
 * tells such a scene apart.
 */
type OrthographicView = { kind: 'orthographic'; position: [number, number]; zoom: number; drawn?: [number, number] }

/** A perspective camera's pose; a following one adds its whole orbit (issue #181 CA-10), so `'follow' in view` narrows to it. */
type PerspectiveView = { kind: 'perspective'; position: Vec3Json; target: Vec3Json; fov: number }

/** Float noise off a pose, so a camera that did not move reports the numbers it was declared with. */
const clean = (value: number): number => Math.round(value * 1e6) / 1e6 || 0

function vector(value: THREE.Vector3): Vec3Json {
  return [clean(value.x), clean(value.y), clean(value.z)]
}

function orthographicView(game: Game, position: { x: number; y: number }): OrthographicView {
  const view: OrthographicView = { kind: 'orthographic', position: [clean(position.x), clean(position.y)], zoom: game.view }
  const pixel = game.pixelFrame.pixel(game.view)
  if (!pixel) return view
  const drawn = game.cameraRig.drawnCenter(game.cameraEffects.state.shake, pixel)
  return { ...view, drawn: [clean(drawn.x), clean(drawn.y)] }
}

export function viewSnapshot(game: Game): RuntimeSnapshotView {
  // The scene's own camera: a host's view camera is not part of the simulated game, and `lookDistance` is the scene camera's.
  const camera = game.cameraRig.sceneCamera
  if (!isPerspectiveCamera(camera)) return orthographicView(game, camera.position)
  camera.updateMatrixWorld()
  const ahead = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(game.cameraRig.lookDistance)
  const pose: PerspectiveView = {
    kind: 'perspective',
    position: vector(camera.position),
    target: vector(camera.position.clone().add(ahead)),
    fov: camera.fov,
  }
  const orbit = game.cameraRig.orbitView
  if (!orbit) return pose
  // A following camera's orbit (issue #181 CA-10): the chosen distance and the placed one.
  return {
    ...pose,
    follow: orbit.follow,
    yaw: clean(orbit.yaw),
    pitch: clean(orbit.pitch),
    distance: clean(orbit.distance),
    distanceActual: clean(orbit.distanceActual),
  }
}
