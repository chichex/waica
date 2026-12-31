import * as THREE from 'three/webgpu'
import {
  isCameraVelocityProvider,
  resolveSceneCamera,
  stepSceneCamera,
  type CameraVelocityProvider,
  type ResolvedSceneCamera,
  type SceneCameraJson,
} from './camera.js'
import type { GameCamera } from './camera-projection.js'
import type { Component } from './component.js'
import type { Entity } from './entity.js'
import { OrbitCamera, type OrbitHost, type OrbitView } from './orbit-camera.js'
import { snapViewCenter, type FramePixels } from './pixel-frame.js'
import { EMISSIVE_LAYER } from './render-layers.js'
import { placePerspectiveCamera, resolvePerspectiveCamera, type PerspectiveSceneCameraJson } from './scene-camera-3d.js'
import type { SceneSpace } from './scene-space.js'
import { StepMotion } from './step-motion.js'

/** What following an entity needs from the Game: the scene's entities and its render projection, and the orbit's input and ray (OrbitHost). */
export interface CameraFollowHost extends OrbitHost {
  find(name: string): Entity | undefined
  /** A logical point in render space (the isometric projection, when the scene has one). */
  renderPoint(x: number, y: number): { x: number; y: number }
  /** The visible world height, i.e. the orthographic zoom, as it is when called. */
  viewHeight(): number
}

const noShake = (): void => {}
const drawnTurn = new THREE.Quaternion()

/** How much a unit view direction still points down -Z after this turn. */
const forwardDot = ({ x, y }: THREE.Quaternion): number => 1 - 2 * (x * x + y * y)

/** Whether an entity, or one it hangs from, went elsewhere at once since the camera last stepped. */
function hasTeleported(entity: Entity): boolean {
  for (let at: Entity | null = entity; at; at = at.parent) if (at.stepMotion.teleported) return true
  return false
}

/**
 * The Game's cameras. The orthographic one is built with the Game and frames
 * every 2D scene; a 3D scene swaps in a perspective one (built on first use).
 * `sceneCamera` is whichever the loaded scene uses (ADR 0027); `camera` is
 * that one, or the host's view camera over a 3D scene while one is set.
 */
export class CameraRig {
  readonly orthographic = new THREE.OrthographicCamera()
  /** What the scene camera moved in the last Simulation Step, read by a frame drawn between two steps (`GameOptions.interpolate`). */
  readonly motion = new StepMotion()
  private perspective: THREE.PerspectiveCamera | null = null
  private current: GameCamera = this.orthographic
  /** A host-owned camera drawn through instead of the scene's (the editor's, issue #173). */
  private view: THREE.PerspectiveCamera | null = null
  private viewLook: (() => number) | undefined
  /** Set once the 2D-scene warning of setViewCamera was logged. */
  private warnedFlatView = false
  private aspect = 1
  /** How far the perspective camera's look point is: the declared target's distance, or the orbit's placed distance. */
  private distance = 1
  private previousDistance = 1
  private startDistance = 1
  /** The orbit of a perspective block that follows an entity (issue #181); null for a fixed camera or a 2D scene. */
  private orbit: OrbitCamera | null = null

  constructor() {
    this.orthographic.position.z = 10
    // Emissive drawables sit on their own layer; an unlit frame draws it in place.
    this.orthographic.layers.enable(EMISSIVE_LAYER)
  }

  /**
   * The camera the frame draws, the Pointer picks and `worldToScreen`
   * projects through: the view camera over a 3D scene while one is set,
   * else the scene camera.
   */
  get camera(): GameCamera {
    return this.view && this.current === this.perspective ? this.view : this.current
  }

  /** The camera placed from the scene's JSON, whatever view camera is set; `adopt` keeps updating it. */
  get sceneCamera(): GameCamera {
    return this.current
  }

  /** Retained across scene swaps, even while a 2D scene temporarily hides it. */
  get viewCamera(): THREE.PerspectiveCamera | null {
    return this.view
  }

  /**
   * Draws a 3D scene through `camera` instead of the scene camera, until
   * cleared with null (issue #173 CA-1): the editor's own camera, which game
   * code never sees because the editor's Game does not simulate. The rig fits
   * its aspect to the view and lets it see the Emissive layer, as it does the
   * scene camera. Over a 2D scene (or none yet) it has no effect and warns
   * once; the camera is still kept, so it takes over when a 3D scene loads.
   * `lookDistance` supplies its live aim for depth of field, if different from the scene camera's.
   */
  setViewCamera(camera: THREE.PerspectiveCamera | null, lookDistance?: () => number): void {
    if (camera && this.current !== this.perspective && !this.warnedFlatView) {
      console.warn('[waica] setViewCamera has no effect over a 2D scene or none: its camera is orthographic')
      this.warnedFlatView = true
    }
    this.view = camera
    this.viewLook = camera ? lookDistance : undefined
    if (!camera) return
    camera.layers.enable(EMISSIVE_LAYER)
    camera.aspect = this.aspect
    camera.updateProjectionMatrix()
  }

  /** The distance from the perspective camera to the point it was aimed at; a snapshot reports its target from it. */
  get lookDistance(): number {
    return this.distance
  }

  /** Records the aim alongside the scene camera pose, only in games that interpolate. */
  measureLookStart(): void {
    this.startDistance = this.distance
  }

  measureLookEnd(): void {
    this.previousDistance = this.motion.isCut ? this.distance : this.startDistance
  }

  /** The view depth of the drawn aim, without changing the simulation's own aim. */
  drawnLookDistance(fraction = 1): number {
    if (this.view && this.camera === this.view) return this.viewLook?.() ?? this.distance
    if (!this.orbiting || this.motion.isCut || fraction === 1) return this.distance
    const back = 1 - fraction
    if (!this.motion.hasTurned) return this.previousDistance * back + this.distance * fraction
    // The camera position and its aim point both go in a straight line between steps. Project their
    // difference onto the drawn view's forward axis, not the forward axis at either end of the step.
    const now = forwardDot(drawnTurn.identity().slerp(this.motion.turnBack, back))
    const before = forwardDot(drawnTurn.invert().multiply(this.motion.turnBack))
    return (this.previousDistance * back) * before + (this.distance * fraction) * now
  }

  /** True while the scene's perspective camera orbits a followed entity. */
  get orbiting(): boolean {
    return this.orbit !== null && this.current === this.perspective
  }

  /** The orbit's yaw, pitch and distances for the Runtime Snapshot; null for any other camera. */
  get orbitView(): OrbitView | null {
    return this.orbiting && this.orbit ? this.orbit.view() : null
  }

  /**
   * Adopts a scene's camera block for its space: a 3D scene gets the
   * perspective camera (the block's, or the defaults), a 2D scene the
   * orthographic one. Returns the orthographic block resolved, for follow
   * and zoom; null when the host keeps control (no block, or a block of the
   * wrong kind for the space, which `validate_project` reports). Its view
   * cuts to the block's framing: no frame is drawn on the way there.
   */
  adopt(json: SceneCameraJson | undefined, space: SceneSpace): ResolvedSceneCamera | null {
    this.motion.cut()
    if (space === '3d') {
      this.useBlock(json?.kind === 'perspective' ? json : undefined)
      return null
    }
    this.current = this.orthographic
    this.orbit = null
    if (!json || json.kind === 'perspective') return null
    return resolveSceneCamera(json)
  }

  /** Back to the orthographic camera, as a Game with no scene has it. */
  reset(): void {
    this.motion.cut()
    this.current = this.orthographic
    this.orbit = null
  }

  /**
   * One Simulation Step of the scene camera: the orbit of a following
   * perspective camera (issue #181), else the orthographic follow of `cam`.
   */
  step(cam: ResolvedSceneCamera | null, host: CameraFollowHost, dt: number): void {
    if (this.orbit && this.perspective && this.current === this.perspective) {
      this.cutWith(host.find(this.orbit.settings.follow))
      // Only a placed camera looks at the orbit's distance; with no followed entity it keeps its declared pose.
      if (this.orbit.step(this.perspective, host, dt)) this.distance = this.orbit.distanceActual
      return
    }
    if (cam) this.follow(cam, host, dt)
  }

  /**
   * Frames the scene camera on what it follows, without input or easing: a
   * following perspective camera goes onto its orbit, so the first frame and
   * snapshot of a loaded scene are framed (issue #181; loadScene calls it once
   * the followed entity has spawned), and the orthographic one centers on
   * `cam`'s target, as a scene load starts it (issue #300: a Save's restore
   * may have moved the target since). The view cuts there, and also when the
   * camera follows nothing: no frame is drawn between the two places.
   */
  place(cam: ResolvedSceneCamera | null, host: CameraFollowHost): void {
    this.motion.cut()
    if (this.orbit && this.perspective && this.current === this.perspective) {
      if (this.orbit.place(this.perspective, host)) this.distance = this.orbit.distanceActual
      return
    }
    const followed = cam?.follow ? host.find(cam.follow) : undefined
    if (!followed || this.current !== this.orthographic) return
    const center = host.renderPoint(followed.position.x, followed.position.y)
    this.orthographic.position.x = center.x
    this.orthographic.position.y = center.y
  }

  /**
   * Where the orthographic camera is drawn from: its simulated center plus
   * a shake `offset`, with its view's edges on whole Frame Pixels when the
   * `frame`'s size in them is given, as in a pixel-perfect scene (ADR 0040).
   * Each axis snaps to its own pixel: the view's width over the frame's,
   * its height over the frame's.
   */
  drawnCenter(offset: { x: number; y: number }, frame: FramePixels | null): { x: number; y: number } {
    const { position, left, right, top, bottom } = this.orthographic
    const x = position.x + offset.x
    const y = position.y + offset.y
    if (!frame) return { x, y }
    const width = right - left
    const height = top - bottom
    return { x: snapViewCenter(x, width / 2, width / frame.width), y: snapViewCenter(y, height / 2, height / frame.height) }
  }

  /**
   * Moves the scene camera to where this frame is drawn from and returns how
   * to put it back: by a Camera Effects shake `offset` (ADR 0020) and, in a
   * pixel-perfect scene, onto whole pixels of a `frame` that many Frame
   * Pixels in size (ADR 0040). The orthographic camera goes to its drawnCenter; a
   * perspective one (issue #181 CA-11) moves along its own right and up,
   * scaled so the look point's image moves as far on screen as it would
   * under an orthographic camera `viewHeight` tall.
   */
  shake(offset: { x: number; y: number }, viewHeight: number, frame: FramePixels | null = null): () => void {
    // Most frames neither shake nor snap: nothing to move, nothing to allocate.
    const still = offset.x === 0 && offset.y === 0
    const camera = this.current === this.perspective ? this.perspective : null
    if (!camera) return still && !frame ? noShake : this.drawFlat(this.drawnCenter(offset, frame))
    if (still) return noShake
    const base = camera.position.clone()
    camera.updateMatrixWorld()
    const perUnit = (2 * this.distance * Math.tan((camera.fov * Math.PI) / 360)) / viewHeight
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
    camera.position.addScaledVector(right, offset.x * perUnit).addScaledVector(up, offset.y * perUnit)
    camera.updateMatrixWorld()
    return () => {
      camera.position.copy(base)
      camera.updateMatrixWorld()
    }
  }

  /** Fits both cameras to the letterboxed view: the orthographic frame from `viewHeight`, the perspective aspect. */
  fit(aspect: number, viewHeight: number): void {
    this.aspect = aspect
    const halfH = viewHeight / 2
    const halfW = halfH * aspect
    const camera = this.orthographic
    camera.left = -halfW
    camera.right = halfW
    camera.top = halfH
    camera.bottom = -halfH
    camera.updateProjectionMatrix()
    for (const lens of [this.perspective, this.view]) {
      if (!lens) continue
      lens.aspect = aspect
      lens.updateProjectionMatrix()
    }
  }

  /** One Simulation Step of the orthographic follow camera (deadzone, lookahead, smoothing, limits). */
  follow(cam: ResolvedSceneCamera, host: CameraFollowHost, dt: number): void {
    const camera = this.orthographic
    const followed = cam.follow ? host.find(cam.follow) : undefined
    this.cutWith(followed)
    const provider = followed?.components.find(
      (c): c is Component & CameraVelocityProvider => isCameraVelocityProvider(c),
    )
    const velocity = provider?.getCameraVelocity()
    const target = followed ? host.renderPoint(followed.position.x, followed.position.y) : null
    const renderVelocity = velocity ? host.renderPoint(velocity.vx, velocity.vy) : { x: 0, y: 0 }
    const next = stepSceneCamera(cam, {
      x: camera.position.x,
      y: camera.position.y,
      halfW: (camera.right - camera.left) / 2,
      halfH: host.viewHeight() / 2,
      target,
      vx: renderVelocity.x,
      vy: renderVelocity.y,
      dt,
    })
    camera.position.x = next.x
    camera.position.y = next.y
  }

  /** The view goes to the new place at once with a followed entity that did. */
  private cutWith(followed: Entity | undefined): void {
    if (followed && hasTeleported(followed)) this.motion.cut()
  }

  /** Puts the orthographic camera at `drawn` for one draw; most frames neither shake nor snap, and move nothing. */
  private drawFlat(drawn: { x: number; y: number }): () => void {
    const flat = this.orthographic
    const { x, y } = flat.position
    if (drawn.x === x && drawn.y === y) return noShake
    flat.position.x = drawn.x
    flat.position.y = drawn.y
    return () => {
      flat.position.x = x
      flat.position.y = y
    }
  }

  private useBlock(json: PerspectiveSceneCameraJson | undefined): void {
    if (!this.perspective) {
      this.perspective = new THREE.PerspectiveCamera()
      // A 3D scene is never lit, so an Emissive drawable is drawn in place on the camera's own layers.
      this.perspective.layers.enable(EMISSIVE_LAYER)
    }
    const resolved = resolvePerspectiveCamera(json)
    placePerspectiveCamera(this.perspective, resolved, this.aspect)
    this.distance = new THREE.Vector3(...resolved.position).distanceTo(new THREE.Vector3(...resolved.target)) || 1
    this.orbit = resolved.orbit ? new OrbitCamera(resolved.orbit) : null
    this.current = this.perspective
  }
}
