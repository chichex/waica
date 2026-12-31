import * as THREE from 'three/webgpu'
import { isPerspectiveCamera } from './camera-projection.js'
import { PointLight } from './components/point-light.js'
import { SpotLight } from './components/spot-light.js'
import type { Game } from './game.js'
import { SharedShadows, type SharedShadowOwner, type SharingLight } from './shared-shadows.js'
import { ShadowTurns, type ShadowCandidate, type ShadowView } from './shadow-turns.js'

/** The lights that a scene's `maxLights` limits: every kind but the Sun. */
export type LimitedLight = PointLight | SpotLight

function isLimitedLight(component: unknown): component is LimitedLight {
  return component instanceof PointLight || component instanceof SpotLight
}

/** Whether three draws the object: neither it nor what it hangs from is hidden. */
function isShown(object: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (!at.visible) return false
  return true
}

/** The sphere around all that a shadow of `range` can fall on: a PointLight's ball, or the one that holds a SpotLight's cone. */
function reachOf(light: SharingLight, position: THREE.Vector3, range: number): THREE.Sphere {
  if (!(light instanceof THREE.SpotLight)) return new THREE.Sphere(position, range)
  const axis = light.target.getWorldPosition(new THREE.Vector3()).sub(position).normalize()
  const slope = Math.tan(light.angle)
  // It passes through the cone's tip and the rim of its base; past 45 degrees the base alone is the widest part.
  const ahead = Math.min(range, (range * (1 + slope * slope)) / 2)
  return new THREE.Sphere(position.clone().addScaledVector(axis, ahead), Math.max(ahead, range * slope))
}

/**
 * The shadows of a scene with `render.shadows.maxLights` (ADR 0067): it hands the Game's lights to ShadowTurns, which
 * chooses, and the chosen ones to SharedShadows, which draws. A scene without the limit reaches neither.
 */
export class LimitedShadows {
  private turns: ShadowTurns<LimitedLight> | null = null
  private maps: SharedShadows | null = null
  /** Set by a new policy or a camera that cut: the shadows show whole at the next choice, without a fade. */
  private unsettled = true

  constructor(private readonly game: Game) {}

  /** The limit in force: none while a host draws through a camera of its own (the editor's), which shows every shadow. */
  get limit(): number | undefined {
    const { space, cameraRig, shadows } = this.game
    return space === '3d' && cameraRig.viewCamera === null ? shadows.policy.maxLights : undefined
  }

  /** Whether the light has a turn: always true without a limit. A limit set since the last choice is chosen for first. */
  hasTurn(component: LimitedLight): boolean {
    this.settle()
    return this.limit === undefined || (this.turns?.holders.includes(component) ?? false)
  }

  restart(): void {
    this.unsettled = true
  }

  /** Chooses at once after the policy or the limit in force changed; otherwise only `stepped` does. */
  settle(): void {
    const { limit } = this
    if (!this.unsettled && this.turns?.limit === limit) return
    this.unsettled = false
    if (this.turns?.limit !== limit) this.turns = limit === undefined ? null : new ShadowTurns(limit)
    const view = this.view()
    if (view) this.turns?.settle(this.candidates(), view)
  }

  /** After a Simulation Step, from the camera it left: never from a drawn frame, whose camera may shake and whose number varies. */
  stepped(): void {
    if (this.unsettled || this.turns?.limit !== this.limit) {
      this.settle()
      return
    }
    if (!this.turns) return
    const view = this.view()
    if (view) this.turns.step(this.candidates(), view)
  }

  /** True when the maps are not those of the limit in force: each light lets go of its own first, and then `renewMaps`. */
  get outdated(): boolean {
    return this.maps?.limit !== this.limit
  }

  renewMaps(): void {
    const { limit } = this
    this.maps?.dispose()
    this.maps = limit === undefined ? null : new SharedShadows(limit)
  }

  /** Whether the light uses the shared maps, as every one does under a limit; one that casts starts reading them here. */
  share(light: SharingLight): boolean {
    if (this.maps && light.castShadow) this.maps.attach(light)
    return this.maps !== null
  }

  /** Stops the light from reading the shared maps, if it does; its turn stays. */
  letGo(light: SharingLight): void {
    this.maps?.detach(light)
  }

  /** The light is gone or casts no more: another may take its turn at once. */
  release(component: LimitedLight): void {
    this.turns?.release(component)
  }

  /** Before a render: each map drawn from where its owner stands now, as dark as its fade says. */
  fitMaps(): void {
    this.maps?.fit(this.owners())
  }

  private owners(): SharedShadowOwner[] {
    const { turns } = this
    if (!turns) return []
    return turns.holders.flatMap((component) => {
      const { light } = component
      return light ? [{ light, settings: this.game.shadows.resolve(component), weight: turns.weight(component) }] : []
    })
  }

  /** The lights that ask for a shadow and light the scene, in its order. */
  private candidates(): ShadowCandidate<LimitedLight>[] {
    const components = this.game.entities.flatMap((entity) => entity.components.filter(isLimitedLight))
    return components.flatMap((component) => {
      const { light, intensity } = component
      if (!light || !isShown(light)) return []
      const { enabled, maxDistance: range } = this.game.shadows.resolve(component)
      if (!enabled) return []
      const position = light.getWorldPosition(new THREE.Vector3())
      return [{ light: component, intensity, range, position, reach: reachOf(light, position, range) }]
    })
  }

  /** What the scene's own camera shows; it looks at what it follows, or at a point on its axis as far as its target was. */
  private view(): ShadowView | null {
    const { sceneCamera: camera, lookDistance } = this.game.cameraRig
    if (!isPerspectiveCamera(camera)) return null
    camera.updateMatrixWorld()
    const focus = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(lookDistance).add(camera.position)
    const seen = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    return { focus, frustum: new THREE.Frustum().setFromProjectionMatrix(seen, camera.coordinateSystem, camera.reversedDepth) }
  }
}
