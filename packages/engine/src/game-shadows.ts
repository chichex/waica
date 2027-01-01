import * as THREE from 'three/webgpu'
import { PointLight } from './components/point-light.js'
import { SpotLight } from './components/spot-light.js'
import { Sun } from './components/sun.js'
import type { ShadowLight } from './components/shadow-light.js'
import type { Game } from './game.js'
import { assertShadowMapCapacity, resolveLightShadow, resolveSceneShadows, type EffectiveSceneShadows, type LightShadowOverrides, type ResolvedLightShadow, type ShadowFilter, type ShadowQuality } from './scene-shadows.js'
import { hasCoverage, isShadowCaster, sceneLights, shadowKind, type ShadowCaster } from './shadow-casters.js'
import type { SharingLight } from './shared-shadows.js'
import { advanceRendererFrame, shadowTextureLimit } from './shadow-renderer.js'
import { StillShadows } from './still-shadow.js'
import { createRangedPointShadow, type RangedPointShadow } from './point-shadow.js'
import { createRangedSpotShadow, installFastPlanarShadowFilter, type RangedSpotShadow } from './spot-shadow.js'
import { LimitedShadows } from './limited-shadows.js'
import { fitSunShadow } from './sun-shadow-camera.js'
import type { SceneJson, SceneRegistry } from './scene.js'
import { resolvePerspectiveCamera } from './scene-camera-3d.js'

/** The live scene's shadow policy; resolving settings never allocates a shadow map. */
export class GameShadows {
  private state = resolveSceneShadows(undefined)
  private appliedFilter = this.state.filter
  private renderer: THREE.WebGPURenderer | null = null
  private readonly pointShadows = new Map<PointLight, RangedPointShadow>()
  private readonly spotShadows = new Map<SpotLight, RangedSpotShadow>()
  private readonly sunFilterCleanups = new WeakMap<THREE.DirectionalLight, () => void>()
  private readonly composing = new WeakSet<ShadowLight>()
  private readonly lastValid = new WeakMap<ShadowCaster, ResolvedLightShadow>()
  private readonly capacityErrors = new WeakMap<ShadowCaster, string>()
  private lastRendererFrame: number | null = null
  private readonly limited: LimitedShadows
  /** Internal: what of each shadow map does not have to be drawn again; `sync` opens its frame and the Game closes it. */
  readonly stills = new StillShadows()

  constructor(private readonly game: Game) {
    this.limited = new LimitedShadows(game)
  }

  connect(renderer: THREE.WebGPURenderer): void {
    this.renderer = renderer
  }

  get policy(): EffectiveSceneShadows {
    return { ...this.state }
  }

  get quality(): ShadowQuality {
    return this.state.quality
  }
  set quality(value: unknown) {
    this.adopt(resolveSceneShadows({ ...this.state, quality: value }))
  }

  /** Scene-wide sampling. A change rebuilds shadow readers before the next frame, without changing Shadow Turns. */
  get filter(): ShadowFilter {
    return this.state.filter
  }
  set filter(value: unknown) {
    this.state = resolveSceneShadows({ ...this.state, filter: value })
  }

  get maxDistance(): number {
    return this.state.maxDistance
  }
  set maxDistance(value: unknown) {
    this.adopt(resolveSceneShadows({ ...this.state, maxDistance: value }))
  }

  /** How many lights cast at once, the Sun apart; null, or anything unreadable, is no limit. Assigning another builds the shaders again. */
  get maxLights(): number | null {
    return this.state.maxLights ?? null
  }
  set maxLights(value: unknown) {
    this.adopt(resolveSceneShadows({ ...this.state, maxLights: value }))
  }

  /** Whether the light casts a shadow now: it asks for one, shadows are on, and it has one of the `maxLights`. */
  isCasting(light: ShadowCaster): boolean {
    return this.resolve(light).enabled && (light instanceof Sun || this.limited.hasTurn(light))
  }

  /** Internal: called when the scene camera cuts to its place (a scene that loaded, a Save put back), so the next frame shows the shadows of that place whole. */
  settle(): void {
    this.limited.restart()
    this.limited.settle()
  }

  /** Internal: called after each Simulation Step. */
  stepped(): void {
    this.limited.stepped()
  }

  loadScene(value: unknown): void {
    this.adopt(resolveSceneShadows(value))
    if (this.game.space !== '3d') for (const light of this.lights()) this.remove(light)
  }

  unloadScene(): void {
    this.state = resolveSceneShadows(undefined)
    if (this.renderer) this.renderer.shadowMap.enabled = false
  }

  /** Validate final composed props, before Entity.add publishes or readies a light. */
  validateAddition(component: ShadowLight): void {
    if (isShadowCaster(component)) this.assertCapacity(this.requested(component))
  }

  /** Check the ready device, even for authored 3D settings in a 2D preview. */
  assertCapacity(settings: ResolvedLightShadow): void {
    if (!this.renderer || !this.game.backend) return
    assertShadowMapCapacity(settings, shadowTextureLimit(this.renderer.backend))
  }

  /** Persisted params are one composed request, not a sequence of active setters. */
  applyParams(component: ShadowLight, props: Record<string, unknown>): void {
    this.validateChange(component, props)
    this.composing.add(component)
    try {
      Object.assign(component, props)
    } finally {
      this.composing.delete(component)
    }
  }

  /** Check an incoming scene before unloadScene destroys the last valid one. */
  validateScene(scene: SceneJson, registry: SceneRegistry): void {
    if (scene.render?.space !== '3d' || !this.game.backend) return
    const policy = resolveSceneShadows(scene.render.shadows)
    const camera = this.game.cameraRig.viewCamera ?? resolvePerspectiveCamera(scene.camera?.kind === 'perspective' ? scene.camera : undefined)
    for (const light of sceneLights(scene, registry, this.game.paramOverrides)) {
      const settings = resolveLightShadow(shadowKind(light), policy, light)
      settings.enabled = settings.enabled && hasCoverage(light, camera, settings.maxDistance)
      this.assertCapacity(settings)
    }
  }

  /** A failing request leaves both the authored live value and its active map unchanged. */
  validateChange(component: ShadowLight, change: LightShadowOverrides | Record<string, unknown>): void {
    if (this.composing.has(component)) return
    const light = this.lights().find((candidate) => candidate === component)
    if (!light || !this.renderer || !this.game.backend || this.game.space !== '3d') return
    const inputs = {
      castShadows: light.castShadows, shadowMapSize: light.shadowMapSize,
      shadowMaxDistance: light.shadowMaxDistance, shadowBias: light.shadowBias,
      shadowNormalBias: light.shadowNormalBias, shadowRadius: light.shadowRadius,
      distance: light instanceof Sun ? undefined : light.distance,
      ...change,
    }
    const settings = this.withCoverage(light, resolveLightShadow(shadowKind(light), this.state, inputs))
    assertShadowMapCapacity(settings, shadowTextureLimit(this.renderer.backend))
  }

  validate(): void {
    this.validatePolicy(this.state)
  }

  resolve(light: ShadowCaster): ResolvedLightShadow {
    const settings = this.effectiveSettings(light, this.requested(light))
    if (settings.enabled) this.lastValid.set(light, settings)
    return settings
  }

  private requested(light: ShadowCaster): ResolvedLightShadow {
    const settings = resolveLightShadow(shadowKind(light), this.state, light)
    return this.withCoverage(light, settings)
  }

  private effectiveSettings(component: ShadowCaster, requested: ResolvedLightShadow): ResolvedLightShadow {
    try {
      this.assertCapacity(requested)
      this.capacityErrors.delete(component)
      return requested
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      if (this.capacityErrors.get(component) !== error.message) {
        console.error(`[waica] shadow request rejected for "${component.entity.name}": ${error.message} Keeping the last supported shadow configuration, or no map if none exists.`)
        this.capacityErrors.set(component, error.message)
      }
      const previous = this.lastValid.get(component)
      return previous && this.renderer && previous.mapSize <= shadowTextureLimit(this.renderer.backend)
        ? this.withCoverage(component, previous)
        : { ...requested, enabled: false }
    }
  }

  /** Called at the render boundary, including paused and edit-mode frames. */
  sync(renderer: THREE.WebGPURenderer): void {
    if (this.game.space !== '3d') {
      renderer.shadowMap.enabled = false
      return
    }
    this.lastRendererFrame = advanceRendererFrame(renderer, this.lastRendererFrame)
    this.stills.openFrame()
    this.game.scene.updateWorldMatrix(true, false)
    this.game.camera.updateWorldMatrix(true, false)
    renderer.shadowMap.enabled = this.game.space === '3d' && this.state.quality !== 'off'
    renderer.shadowMap.type = THREE.PCFShadowMap
    const lights = this.lights()
    for (const component of [...this.pointShadows.keys(), ...this.spotShadows.keys()]) {
      if (!lights.includes(component)) this.remove(component)
    }
    this.limited.settle()
    this.renewReaders(lights)
    for (const component of lights) this.syncLight(component)
    this.limited.fitMaps()
  }

  private renewReaders(lights: ShadowCaster[]): void {
    const filterChanged = this.appliedFilter !== this.state.filter
    const limitChanged = this.limited.outdated
    if (!filterChanged && !limitChanged) return
    // letGo invalidates Three's cached shader nodes without releasing the lights' turns.
    for (const component of lights) {
      if ((filterChanged && this.hasReader(component)) || (limitChanged && !(component instanceof Sun))) this.letGo(component)
    }
    this.limited.renewMaps(this.state.filter)
    this.appliedFilter = this.state.filter
  }

  private hasReader(component: ShadowCaster): boolean {
    // A viewport overlay can prepare a SpotLight before its first render.
    return component.light?.castShadow === true || (component instanceof SpotLight && this.spotShadows.has(component))
  }

  private syncLight(component: ShadowCaster): void {
    const light = component.light
    if (!light) return
    const settings = this.resolve(component)
    if ((light.castShadow || light.shadow.map) && !settings.enabled) {
      this.remove(component)
    }
    this.setCasting(light, settings.enabled)
    if (!(light instanceof THREE.DirectionalLight) && this.limited.share(light)) return
    this.stills.install(light, settings.enabled)
    light.shadow.mapSize.set(settings.mapSize, settings.mapSize)
    // setSize retires GPU storage while preserving nodes held by cached materials.
    light.shadow.map?.setSize(settings.mapSize, settings.mapSize)
    light.shadow.bias = settings.bias
    light.shadow.normalBias = settings.normalBias
    light.shadow.radius = settings.radius
    if (component instanceof Sun) this.fitSun(component, settings)
    else if (settings.enabled) this.syncRange(component, settings)
  }

  private setCasting(light: THREE.DirectionalLight | SharingLight, enabled: boolean): void {
    if (light instanceof THREE.DirectionalLight && enabled && !light.castShadow && this.state.filter === 'fast') {
      this.sunFilterCleanups.set(light, installFastPlanarShadowFilter(light.shadow))
    }
    light.castShadow = enabled
  }

  /** Prepare host overlays from the same current fit, without allocating or rendering. */
  prepareSunCamera(component: Sun): THREE.OrthographicCamera | null {
    const light = component.light
    if (!light) return null
    this.game.scene.updateWorldMatrix(true, false)
    this.game.camera.updateWorldMatrix(true, false)
    return this.fitSun(component, this.resolve(component)) ? light.shadow.camera : null
  }

  private fitSun(component: Sun, settings: ResolvedLightShadow): boolean {
    const camera = this.game.camera
    if (!component.light || !(camera instanceof THREE.PerspectiveCamera)) return false
    return fitSunShadow({ light: component.light, camera, settings, direction: component.direction })
  }

  /** Point and spot shadows keep their own range, independent of the light's distance. */
  /** Prepare host overlays from the spot's current range and cone, without allocating or rendering. */
  prepareSpotCamera(component: SpotLight): THREE.PerspectiveCamera | null {
    const light = component.light
    if (!light) return null
    const settings = this.resolve(component)
    if (!settings.enabled) return null
    this.syncSpot(component, settings)
    light.updateWorldMatrix(true, false)
    light.target.updateWorldMatrix(true, false)
    light.shadow.updateMatrices(light)
    return light.shadow.camera
  }

  private syncRange(component: PointLight | SpotLight, settings: ResolvedLightShadow): void {
    if (component instanceof PointLight) this.syncPoint(component, settings)
    else this.syncSpot(component, settings)
  }

  private syncPoint(component: PointLight, settings: ResolvedLightShadow): void {
    if (!component.light) return
    let adapter = this.pointShadows.get(component)
    if (!adapter) {
      adapter = createRangedPointShadow(component.light, this.state.filter)
      this.stills.keep(adapter.node)
      this.pointShadows.set(component, adapter)
    }
    adapter.sync(settings.maxDistance)
  }

  private syncSpot(component: SpotLight, settings: ResolvedLightShadow): void {
    if (!component.light) return
    let adapter = this.spotShadows.get(component)
    if (!adapter) {
      adapter = createRangedSpotShadow(component.light, this.appliedFilter)
      this.spotShadows.set(component, adapter)
    }
    adapter.sync(settings.maxDistance)
  }

  private withCoverage(light: ShadowCaster, settings: ResolvedLightShadow): ResolvedLightShadow {
    const camera = this.game.camera
    const enabled = this.game.space === '3d' && settings.enabled
      && hasCoverage(light, camera instanceof THREE.PerspectiveCamera ? camera : null, settings.maxDistance)
    return { ...settings, enabled }
  }

  /** The light is gone, or casts no more: frees its map and its turn. */
  remove(component: ShadowCaster): void {
    if (!(component instanceof Sun)) this.limited.release(component)
    this.letGo(component)
  }

  /** Notify Three's analytic light node as well as disposing the exposed target. */
  private letGo(component: ShadowCaster): void {
    if (component instanceof PointLight) {
      this.pointShadows.get(component)?.dispose()
      this.pointShadows.delete(component)
    }
    if (component instanceof SpotLight) {
      this.spotShadows.get(component)?.dispose()
      this.spotShadows.delete(component)
    }
    const light = component.light
    if (!light) return
    if (light instanceof THREE.DirectionalLight) {
      this.sunFilterCleanups.get(light)?.()
      this.sunFilterCleanups.delete(light)
    } else this.limited.letGo(light)
    this.stills.remove(light)
    light.dispose()
    light.shadow.map = null
    light.castShadow = false
  }

  private adopt(policy: EffectiveSceneShadows): void {
    this.validatePolicy(policy)
    this.state = policy
    this.limited.restart()
  }

  private validatePolicy(policy: EffectiveSceneShadows): void {
    if (!this.renderer || !this.game.backend || this.game.space !== '3d') return
    const limit = shadowTextureLimit(this.renderer.backend)
    for (const light of this.lights()) {
      const settings = resolveLightShadow(shadowKind(light), policy, light)
      assertShadowMapCapacity(this.withCoverage(light, settings), limit)
    }
  }

  private lights(): ShadowCaster[] {
    return this.game.entities.flatMap((entity) => entity.components.filter(isShadowCaster))
  }
}
