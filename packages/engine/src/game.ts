import * as THREE from 'three/webgpu'
import { AssetLoader, type SpriteArt } from './assets/asset-loader.js'
import { rememberAssetUri } from './assets/asset-names.js'
import { AudioSubsystem } from './audio/audio-subsystem.js'
import { listenerPosition, screenPanOf } from './audio/spatial.js'
import type { ResolvedSceneCamera, SceneCameraJson } from './camera.js'
import { worldToNormalized, type GameCamera, type WorldPoint } from './camera-projection.js'
import { CameraRig, type CameraFollowHost } from './camera-rig.js'
import { advanceCameraEffects, CameraEffects, layoutCameraEffects } from './camera-effects.js'
import type { Component } from './component.js'
import { Entity } from './entity.js'
import { EntityUpdateSchedules } from './entity-update-schedules.js'
import { Emitter } from './events.js'
import { RigidBody } from './components/rigid-body.js'
import { ShadowLight } from './components/shadow-light.js'
import { consumeSimulationSteps, SIMULATION_STEP, snapElapsedToStep } from './fixed-step.js'
import type { GameOptions, GameResolution, ParamOverrides, SceneCatalog, UpdateFn } from './game-options.js'
import { gameRuntimeBridgeHost } from './game-runtime-bridge.js'
import { advanceGameTime, GameTime } from './game-time.js'
import { GameShadows } from './game-shadows.js'
import { Input } from './input.js'
import { installLocalLightRange } from './local-light-range-3d.js'
import { PhysicsHost } from './physics-3d/physics-host.js'
import { defaultPlatformBackend } from './platform/desktop-platform-backend.js'
import type { PlatformAchievements, PlatformBackend } from './platform/platform-backend.js'
import { PixelFrame } from './pixel-frame.js'
import { createGamePointer, type Pointer } from './pointer.js'
import { Saves } from './saves/saves.js'
import { GamePost } from './post-effects.js'
import { activeRuntimeBridgeHook, EngineRuntimeBridge } from './runtime-bridge.js'
import { FrameComposer } from './lit-frame.js'
import { projectIsometric } from './projection.js'
import { canvasBackground, capPixelRatio, createGameRenderer } from './render-output.js'
import { RenderReadiness, type RenderBackend } from './render-readiness.js'
import { applyYSort } from './render-sort.js'
import { spawnPrefabEntity, type SpawnPrefabOptions, type SceneRegistry, type SceneRenderJson } from './scene.js'
import { SceneChanges } from './scene-changes.js'
import { sceneDrainsOf } from './scene-drains.js'
import { ScenePrograms } from './scene-programs.js'
import { resolveSceneSimulation, type SceneSimulationJson } from './scene-simulation.js'
import { SceneSurroundings3d } from './scene-surroundings-3d.js'
import { SceneAmbientLight3d } from './scene-lights-3d.js'
import { resolveRenderPolicy, type SceneSpace } from './scene-space.js'
import { GameLighting } from './scene-lighting.js'
import { runSimulationStep } from './simulation-phases.js'
import { SolidIndex } from './solid-index.js'
import { createSpriteBatches, type SpriteBatches } from './sprite-batches.js'
import { createSpatialQuery, type SpatialQuery } from './spatial-query.js'
import { Stats } from './stats.js'
import { StepInterpolation } from './step-interpolation.js'
import { prepareForCamera } from './prepare-for-camera.js'
import { resolveTransforms } from './transform-resolve.js'
import { anchoredPiecesOf, GameUi } from './ui.js'
import { componentClassOf } from './component-registry.js'

/**
 * Engine core: loop, unified 2D/3D three scene, orthographic camera,
 * entities with components, and input. See DESIGN.md.
 */
export class Game {
  readonly scene = new THREE.Scene()
  readonly input: Input
  readonly pointer: Pointer
  readonly query: SpatialQuery
  readonly entities: Entity[] = []
  readonly events = new Emitter()
  readonly stats: Stats
  /** The HTML UI layer: presentation-only pieces toggled from code. */
  readonly ui: GameUi
  /** The audio mixer: channels, master, playback. See ADR 0012, ADR 0013. */
  readonly audio: AudioSubsystem
  /**
   * The texture cache: `preload`, `prepare`, `status` and the Assets Ready
   * promise `ready()`. It keeps every image until `release()` or `dispose()`:
   * session-scoped (ADR 0011), `unloadScene()` frees only the images of a scene's
   * Environment Light and sky. See ADR 0019.
   */
  readonly assets: AssetLoader
  /**
   * Shake, Fade and Flash, beside `camera` and never written into it
   * (ADR 0020). A Fade survives `unloadScene()`; a Shake or Flash does not.
   */
  readonly cameraEffects: CameraEffects
  /** Simulated scheduling: `after`, `every`, `tween`, `now` (ADR 0017), and the speed of it all, `scale`. */
  readonly time = new GameTime()
  /** The live scene's Ambient Light, Lights and, in 3D, Environment Light, fog and sky (ADR 0026, ADR 0075, ADR 0077); it dies with its scene. */
  readonly lighting = new GameLighting()
  /** Scene-scoped 3D shadow policy, independent of Ambient Light. */
  readonly shadows = new GameShadows(this)
  /** The live scene's Post Effects (vignette, color grade, exposure, gamma, HDR, bloom, ambient occlusion); they die with their scene. */
  readonly post = new GamePost()
  /** The live scene's Solids by where they stand (ADR 0065); package-internal, read through `nearSolids`. */
  readonly solidIndex = new SolidIndex(this)
  /** The live 3D scene's Rapier world and bodies (ADR 0028); package-internal, read by the physics components and the Runtime Snapshot. */
  readonly physics: PhysicsHost
  /** Save and load (ADR 0037): session-scoped, like the stats. */
  readonly saves: Saves
  /** Where the live scene's frame sits on the canvas and, in a pixel-perfect scene, its pixel grid (ADR 0040). */
  readonly pixelFrame: PixelFrame
  /** Registry retained by loadScene for runtime prefab spawning. */
  registry: SceneRegistry | null = null
  paramOverrides: ParamOverrides = {}
  /**
   * With false, the loop keeps rendering but runs no component updates
   * or collisions: a paused game, or the editor's edit mode. The `onFrame`
   * hooks still run.
   */
  simulate = true
  /**
   * @internal Editor support, not a stable API: true in the editor's edit
   * mode, where the components' `onFrame` does not run. `simulate` is false
   * there too, but also in a paused game, where it does.
   */
  editing = false
  /** @internal Editor-only composition over the finished 3D frame, still in its drawn pose. */
  drawEditOverlay: ((renderer: THREE.WebGPURenderer) => void) | null = null

  /** The browser or the desktop shell (ADR 0032). */
  private readonly platform: PlatformBackend
  /** WebGPU when the browser offers it, else three's WebGL2 fallback (ADR 0025). */
  private readonly renderer: THREE.WebGPURenderer
  private readonly readiness: RenderReadiness
  private readonly resizeObserver: ResizeObserver
  /** What the last setSize was given; zeros before the first one. */
  private canvasSize = { width: 0, height: 0, pixelRatio: 0 }
  /** What `maxPixelRatio` reads: the option, or the last value assigned. */
  private pixelRatioCap: number
  /** Scene-scoped Sprite Batches (ADR 0024) but the prepared ones; `render.batch: false` opts a scene out. */
  private readonly spriteBatches: SpriteBatches
  /** The compiled shaders of 3D scenes, kept from one to the next (ADR 0080). */
  private readonly programs = new ScenePrograms(() => this.renderer)
  /** What `assets.prepare()` and `assets.release()` reach: all of it is built after `assets`. */
  private readonly spriteArt: SpriteArt = {
    ready: () => this.readiness.promise.then(() => true, () => false),
    prepare: (url, pixelArt) => this.frame.prepare({ texture: url, pixelArt, shape: 'rectangle' }),
    idleClones: (url) => this.spriteBatches.idleClones(url),
    releaseIdle: (url) => this.spriteBatches.releaseIdle(url),
  }
  /** What draws each frame between the last two steps; null without `GameOptions.interpolate`. */
  private readonly interpolation: StepInterpolation | null
  /** Off, lit or through the Post Effects: how each frame is drawn (ADR 0026). */
  private readonly frame: FrameComposer
  private readonly updateFns = new Set<UpdateFn>()
  private readonly frameFns = new Set<() => void>()
  /** Each entity's Component Update Schedule (ADR 0004), resolved once per composition. */
  private readonly updateSchedules = new EntityUpdateSchedules()
  private readonly resolution: GameResolution | null
  /** The constructor's viewHeight — unloadScene() restores it. */
  private readonly baseViewHeight: number
  private viewHeight: number
  private sceneCamera: ResolvedSceneCamera | null = null
  /** The orthographic camera of 2D scenes and the perspective one of 3D scenes (ADR 0027); read by the Runtime Snapshot, not part of the game-facing API. */
  readonly cameraRig = new CameraRig()
  private sceneSpace: SceneSpace = '2d'
  /** A 3D scene's stereo pan, reading the live camera at every call (built once, not per frame). */
  private readonly screenPan = screenPanOf(() => this.camera)
  /** What following an entity reads from the Game, built once rather than per Simulation Step. */
  private readonly followHost: CameraFollowHost = {
    find: (name) => this.find(name),
    renderPoint: (x, y) => this.renderPoint(x, y),
    viewHeight: () => this.viewHeight,
    input: () => this.input,
    // Fixed level geometry only (a Collider with no RigidBody): a character or a crate crossing behind the Player never moves the camera.
    rayDistance: ({ origin, direction, maxDistance, exclude }) =>
      this.query.ray(origin, direction, maxDistance, { exclude, without: [RigidBody] })?.distance ?? null,
  }
  private renderSort: 'y' | null = null
  private sceneProjection: 'isometric' | null = null
  /** The Ambient Light of a 3D scene, fed by `lighting.ambient` (ADR 0027). */
  private readonly ambientLight3d = new SceneAmbientLight3d(this.scene)
  /** The Environment Light and the sky of a 3D scene, fed by `lighting`; package-internal, told by loadScene when a scene replaces another. */
  readonly surroundings3d: SceneSurroundings3d
  /** Timestamp of the last animation frame; null until the loop's first frame seeds it. */
  private lastTime: number | null = null
  /** Seconds of elapsed time not yet worth a whole Simulation Step (ADR 0014). */
  private stepRemainder = 0
  /** Seconds discarded by frame-rate snapping, not yet repaid (round 3 correctness). */
  private snapResidual = 0
  private runtimeBridge: EngineRuntimeBridge | null = null
  /** The scene catalog, the change queued for the next frame and the wait of loadSceneCompiled (ADR 0089). */
  private readonly sceneChanges = new SceneChanges(this, {
    isMidFrame: () => this.insideFrame,
    compileAhead: (isLive) => this.compileAhead(isLive),
  })
  /**
   * How audio and `assets.preload()` resolve a URI: late, through the catalog
   * registered via registerSceneCatalog at call time, never game.registry.
   * unloadScene() nulls the latter but leaves the catalog (and its resolver)
   * untouched, which is exactly what a { scope: 'session' } music bed needs
   * across a scene swap, and the catalog outlives every scene.
   */
  private readonly resolveSessionAsset = (uri: string): string => rememberAssetUri(this.sceneChanges.catalog?.registry.resolveAsset?.(uri) ?? uri, uri)
  /** True for the whole extent of a runFrame() call, incl. its tail. */
  private insideFrame = false
  /** Set by dispose(): a disposed Game never starts again nor reports its renderer (review #3). */
  private disposed = false
  private playing = false

  constructor(options: GameOptions) {
    const { canvas, background = 0x1a1a2e, viewHeight = 10, antialias = true, maxPixelRatio = 2 } = options
    this.baseViewHeight = viewHeight
    this.viewHeight = viewHeight
    this.resolution = options.resolution ?? null
    this.interpolation = options.interpolate === true ? new StepInterpolation(this) : null
    this.input = new Input(options.bindings, {
      gamepadDeadZone: options.gamepadDeadZone,
      canvas,
      // A click takes the pointer lock only while an orbit camera plays (never in the editor's edit mode).
      lockOnClick: () => this.orbitPlays,
      // The wheel zooms the orbit; any other scene leaves the page's scroll alone (CA-2 as amended).
      preventsWheelScroll: () => this.orbitPlays,
    })
    this.query = createSpatialQuery(this)
    this.stats = new Stats(options.stats)
    this.ui = new GameUi(this.stats, () => canvas.parentElement ?? document.body, {
      input: this.input, touchControls: options.touchControls, cancelTouchLook: () => this.pointer.cancelTouchLook(),
    })
    anchoredPiecesOf(this.ui).connect(() => ({
      camera: this.camera,
      viewport: this.pixelFrame.viewport(canvas.clientWidth, canvas.clientHeight),
      projection: this.sceneProjection,
    }))
    this.audio = new AudioSubsystem({ canvas, backend: options.audio, resolveAsset: this.resolveSessionAsset })
    const { textures: backend, models } = options
    this.assets = new AssetLoader({ backend, models, sprites: this.spriteArt, resolveAsset: this.resolveSessionAsset, renderer: () => this.readiness.promise.then(() => this.renderer, () => null) })
    this.spriteBatches = createSpriteBatches(this, this.assets, this.programs)
    this.physics = new PhysicsHost(this, options.physics, options.navigation3d)
    this.platform = options.platform ?? defaultPlatformBackend()
    this.saves = new Saves(this, options.saves)
    this.cameraEffects = new CameraEffects({
      host: () => canvas.parentElement ?? document.body,
      // One screen pixel in world units: the shake snaps to it (never the base).
      pixel: () => (this.resolution ? this.viewHeight / this.resolution.height : null),
    })
    this.pixelRatioCap = maxPixelRatio
    this.renderer = createGameRenderer(canvas, { antialias, maxPixelRatio })
    this.shadows.connect(this.renderer)
    this.surroundings3d = new SceneSurroundings3d(this, this.renderer, this.resolveSessionAsset)
    this.pixelFrame = new PixelFrame(this.renderer, this.resolution)
    this.readiness = new RenderReadiness(this.renderer, (error) => {
      if (!this.disposed) activeRuntimeBridgeHook()?.fail?.({ code: 'render-backend-failed', message: error.message })
    })
    this.scene.background = canvasBackground(background)
    this.frame = new FrameComposer({ game: this, renderer: this.renderer, spriteBatches: this.spriteBatches, resolution: this.resolution, antialias })
    this.pointer = createGamePointer(canvas, this, () => this.playing && this.orbitPlays)
    this.resize()
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas)
  }

  /**
   * Resolves once the renderer can draw; rejects, naming both Render
   * Backends, when neither initializes. While the live scene is 3D it also
   * waits for the physics module, and rejects naming its package if that
   * fails to load (ADR 0028).
   * Frames before it simulate but draw nothing, so a host awaits it before
   * its first frame (ADR 0025).
   */
  ready(): Promise<void> {
    const ready = this.physics.whenReady(this.readiness.promise)
    return this.sceneSpace === '3d' ? ready.then(() => this.shadows.validate()) : ready
  }

  /** The Render Backend the renderer settled on; null until ready() resolved. */
  get backend(): RenderBackend | null {
    return this.readiness.backend
  }

  /** Whether `quit()` closes the game: true in the desktop shell, false on the web (ADR 0032). */
  get canQuit(): boolean {
    return this.platform.canQuit
  }

  /** Store achievements and stats (ADR 0032): unavailable on the web, where every call is a no-op. */
  get achievements(): PlatformAchievements {
    return this.platform.achievements
  }

  /** Closes the desktop app; on the web, where a page cannot close itself, it does nothing. */
  quit(): void {
    this.platform.quit()
  }

  /** Enters or leaves fullscreen. Never rejects: a browser refuses without a user gesture. */
  setFullscreen(on: boolean): Promise<void> {
    return this.platform.setFullscreen(on)
  }

  /**
   * Whether the game is fullscreen now. In the desktop shell it asks the main
   * process synchronously: read it on a key press or when a menu opens, not
   * every frame.
   */
  isFullscreen(): boolean {
    return this.platform.isFullscreen()
  }

  /** Creates a live entity in the scene. */
  spawn(name: string): Entity {
    const entity = new Entity(this, name)
    entity.setProjected(this.sceneProjection === 'isometric')
    this.entities.push(entity)
    this.scene.add(entity.node)
    return entity
  }

  /** Instantiates a registered prefab after a scene has supplied the registry; it may hang from a `parent` (ADR 0050). */
  spawnPrefab(prefab: string, options: SpawnPrefabOptions = {}): Entity | null {
    return spawnPrefabEntity(this, prefab, options)
  }

  /** Finds an entity by name. */
  find(name: string): Entity | undefined {
    return this.entities.find((e) => e.name === name)
  }

  /**
   * Destroys the live scene — every entity (Entity.destroy(), so onDestroy
   * cascades and GPU resources release) and its scene-scoped UI — and
   * leaves the Game as newly constructed: no registry, no scene camera, no
   * render sort or projection, viewHeight back to the constructor's, time
   * scale back to 1.
   * Session-scoped state (stats, paramOverrides, subscriptions, the scene
   * catalog) is untouched. See ADR 0011. Public: the seam `loadScene` calls
   * to replace a scene, and how a host leaves the Game with none loaded.
   * Only in `loadScene` do the images and shaders wait for the next scene
   * (issues #410, #488): called on its own, this frees them at once, all but
   * the glb files, which `assets` keeps until dispose().
   */
  unloadScene(): void {
    this.pointer.cancelTouchLook()
    this.ui.unloadScene()
    this.audio.unloadScene()
    // Scene-scoped timers/tweens die here too (ADR 0017): before entities are
    // destroyed below, so an owner's own destroy() cancellation is a no-op.
    this.time.cancelSceneScoped()
    this.cameraEffects.unloadScene()
    this.lighting.unloadScene()
    this.shadows.unloadScene()
    this.post.unloadScene()
    // An explicit unload means "no scene": a swap queued earlier this frame
    // would otherwise flush next frame and resurrect one. Whoever waits for this scene to show is told it will not.
    this.sceneChanges.leave()
    // Entity.destroy() splices itself out of `this.entities` in place — the
    // Pointer holds that array by reference, so it must never be reassigned.
    for (const entity of [...this.entities]) entity.destroy()
    // After the cascade, whose onDestroy hooks may still write it: the next scene starts at normal speed.
    this.time.scale = 1
    // After the cascade removed every body: the world goes with its scene.
    this.physics.unloadScene()
    // After the cascade too: an entity an onDestroy spawned outlives the scene, and the next read files it.
    this.solidIndex.clear()
    // Drains transferred by the destruction cascade above are scene-scoped too.
    sceneDrainsOf(this).clear()
    // After the cascade freed every slot: the batches go with their scene, but the prepared ones, those a survivor still shows and,
    // for a while, those of a scene that another replaces.
    this.spriteBatches.unload()
    // After the entities too: one of them may have shown one of its images.
    this.surroundings3d.unload()
    this.registry = null
    this.renderSort = null
    this.sceneProjection = null
    this.sceneCamera = null
    this.sceneSpace = '2d'
    this.cameraRig.reset()
    this.sceneChanges.name = null
    this.pixelFrame.adopt(false)
    this.setViewHeight(this.baseViewHeight)
  }

  /** Registers the Project's scenes by name, resolved by loadSceneByName. */
  registerSceneCatalog(catalog: SceneCatalog): void {
    this.sceneChanges.catalog = catalog
  }

  /** The live scene's name (its catalog key), or null with no scene loaded. */
  get sceneName(): string | null {
    return this.sceneChanges.name
  }

  /** Names registered via registerSceneCatalog, in registration order. */
  get availableScenes(): string[] {
    const { catalog } = this.sceneChanges
    return catalog ? Object.keys(catalog.scenes) : []
  }

  /**
   * Resolves `name` through the registered catalog and loads it, replacing
   * the live scene. An unknown name warns and leaves the live scene
   * untouched. Triggered mid-frame (e.g. from a SceneTransition's
   * onCollide/onInteract) the swap is deferred to the very start of the
   * next runFrame — dispatchCollisions finishes its frozen pair snapshot for
   * the outgoing scene, and the incoming scene's entities are present only
   * from the next frame. Called from outside a frame (boot, or the Runtime
   * Bridge's `scene` control operation) it applies synchronously and wins
   * over anything queued earlier this frame. A second mid-frame request
   * loses to the first and says so. Returns whether the load took effect.
   * Once it loaded, deferred or not, `events` emits 'sceneLoaded' with its name.
   */
  loadSceneByName(name: string): boolean {
    return this.sceneChanges.load(name)
  }

  /**
   * `loadSceneByName` that compiles a 3D scene before it shows it (ADR 0089). The scene changes as there, at once or at
   * the next frame, 'sceneLoaded' included; until it is ready it is neither drawn nor simulated: the canvas keeps its
   * last picture, and the UI, the Camera Effects and the audio go on. Resolves true once the scene can be drawn, and
   * false when it was not loaded or another change, `unloadScene()` or `dispose()` came first. A 2D scene is ready at
   * once, and a compile that fails shows the scene as `loadSceneByName` would. Rejects only with what the load throws.
   */
  loadSceneCompiled(name: string): Promise<boolean> {
    return this.sceneChanges.loadCompiled(name)
  }

  /** Loads persisted parameter overrides (waica.params.json). */
  async loadParams(url: string): Promise<void> {
    try {
      const res = await fetch(url)
      if (res.ok) this.paramOverrides = (await res.json()) as ParamOverrides
    } catch {
      // no params file: the archetype defaults apply
    }
  }

  /** Applies persisted overrides to a freshly added component. */
  applyParamOverrides(entity: Entity, component: Component): void {
    const Class = componentClassOf(component)
    const override = this.paramOverrides[entity.name]?.[Class.componentName]
    if (!override) return
    if (component instanceof ShadowLight) this.shadows.applyParams(component, override)
    else Object.assign(component, override)
  }

  /**
   * Registers a function that runs once per Simulation Step, with the step
   * as its dt (ADR 0014). While the Game is not simulating (the editor's edit
   * mode) it runs once per render frame instead, so a host can keep drawing
   * its overlays. Neither way while a `loadSceneCompiled` scene waits to be shown. Returns the unsubscribe.
   */
  onUpdate(fn: UpdateFn): () => void {
    this.updateFns.add(fn)
    return () => this.updateFns.delete(fn)
  }

  /**
   * Registers a function that runs once per drawn frame, after the components'
   * `onFrame` and before the draw, also with zero steps and while the Game is
   * not simulating. While a `loadSceneCompiled` scene waits to be shown it runs
   * only once, as the frame to compile is prepared. For work that only feeds the
   * picture: it reads the simulation and never changes it (ADR 0014). Returns
   * the unsubscribe.
   */
  onFrame(fn: () => void): () => void {
    this.frameFns.add(fn)
    return () => this.frameFns.delete(fn)
  }

  /**
   * Adopts a scene's render block. Called by loadScene; without a block the
   * draw order stays layer-banded with spawn-order ties.
   */
  setSceneRender(json?: SceneRenderJson): void {
    const { space, sort, projection, pixelPerfect } = resolveRenderPolicy(json)
    this.sceneSpace = space
    if (space === '3d') installLocalLightRange(this.renderer.lighting, this.scene)
    this.renderSort = sort
    // A pixel-perfect frame shows at a whole scale: its viewport changes with the switch.
    if (this.pixelFrame.adopt(pixelPerfect)) this.resize()
    this.spriteBatches.enabled = json?.batch !== false
    this.lighting.loadScene(json)
    this.surroundings3d.sync()
    this.shadows.loadScene(json?.shadows)
    this.post.loadScene(json)
    this.physics.enterScene(space)
    if (projection === this.sceneProjection) return
    this.sceneProjection = projection
    for (const entity of this.entities) {
      entity.setProjected(projection === 'isometric')
      for (const component of entity.components) component.onProjectionChange?.(projection)
    }
  }

  /** Adopts a scene's simulation block (gravity); called by loadScene beside setSceneRender. */
  setSceneSimulation(json?: SceneSimulationJson): void {
    this.physics.setSimulation(resolveSceneSimulation(json))
  }

  /**
   * Adopts a scene's camera block: jumps to its framing and, while
   * simulating, follows/clamps per its settings. Called by loadScene.
   */
  setSceneCamera(json?: SceneCameraJson): void {
    // No orthographic block (none, or a 3D scene): leave the camera to the host.
    const cam = (this.sceneCamera = this.cameraRig.adopt(json, this.sceneSpace))
    if (!cam) return
    // With a follow target the declared position is moot: start centered on
    // the target so play begins framed like the editor shows it.
    const followed = cam.follow ? this.find(cam.follow) : undefined
    const center = followed
      ? this.renderPoint(followed.position.x, followed.position.y)
      : { x: cam.position[0], y: cam.position[1] }
    this.camera.position.x = center.x
    this.camera.position.y = center.y
    this.setViewHeight(cam.zoom)
  }

  /**
   * Frames the scene camera on what it follows (orbit or 2D center); loadScene calls it after the spawns (issue #181),
   * a load after restoring (#300). With `GameOptions.interpolate`, a game that moves the camera itself calls it to cut
   * to the new place: a camera that follows nothing stays where it is, and no frame is drawn on the way.
   */
  placeSceneCamera(): void {
    this.cameraRig.place(this.sceneCamera, this.followHost)
    this.shadows.settle()
  }

  start(): void {
    if (this.disposed) return
    const activation = activeRuntimeBridgeHook()
    if (activation) {
      if (!this.runtimeBridge) {
        const host = gameRuntimeBridgeHost(this, {
          step: (onStep) => this.runFrame(1, onStep),
          resume: (onStep) => this.resumeRuntime(onStep),
          pause: () => this.stop(),
        })
        this.runtimeBridge = new EngineRuntimeBridge(this.renderer.domElement, activation, host)
        activation.register(this.runtimeBridge)
        this.audio.setSilenced(true)
        window.addEventListener('pagehide', this.unregisterRuntimeBridge)
      }
      this.renderSurface()
      // Started before ready(): the paused frame draws once the renderer can, frame unchanged.
      if (!this.readiness.isReady) {
        this.readiness.whenReady(() => {
          if (this.runtimeBridge) this.renderSurface()
        })
      }
      return
    }
    this.resetClock()
    this.setAnimationLoop((time) => this.tick(time))
  }

  stop(): void {
    this.pointer.cancelTouchLook()
    this.setAnimationLoop(null)
  }

  /** Internal: called by Entity.destroy(). Its Anchored Pieces go (or freeze) with it. */
  removeEntity(entity: Entity): void {
    anchoredPiecesOf(this.ui).release(entity)
    const i = this.entities.indexOf(entity)
    if (i !== -1) this.entities.splice(i, 1)
  }

  /** The scene's render projection; null keeps logical and render space identical. */
  get projection(): 'isometric' | null {
    return this.sceneProjection
  }

  /**
   * The yaw of the scene's orbit camera in degrees — 0 looks toward -z, 90
   * toward +x — or null when the scene camera follows nothing (issue #181);
   * what a camera-relative mover rotates its input by.
   */
  get cameraYaw(): number | null {
    return this.cameraRig.orbitView?.yaw ?? null
  }

  /** The live scene's space (`render.space`); `'2d'` with no scene (ADR 0027). */
  get space(): SceneSpace { return this.sceneSpace }

  /** The camera the live scene draws with: orthographic in 2D scenes, perspective in 3D ones, or a host's view camera over a 3D one (`cameraRig.setViewCamera`). */
  get camera(): GameCamera {
    return this.cameraRig.camera
  }

  /**
   * Where a logical point falls on the canvas, in CSS px from its top-left
   * corner inside the letterbox; null when a perspective camera cannot see it
   * (behind its near plane). The one projection Anchored Pieces, spatial
   * audio and the editor share (CA-6). It reads the camera where it is: while
   * a frame is drawn (Anchored Pieces), from a shaken or pixel-perfect
   * camera's drawn center (ADR 0020, ADR 0040); otherwise the simulated one.
   */
  worldToScreen(point: WorldPoint): { x: number; y: number } | null {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement
    const view = this.pixelFrame.viewport(w, h)
    const render = this.renderPoint(point.x, point.y)
    const at = worldToNormalized(this.camera, { x: render.x, y: render.y, z: point.z })
    return at && { x: view.x + at.nx * view.width, y: view.y + at.ny * view.height }
  }

  /**
   * Where between the last two Simulation Steps this frame is drawn, from 0 (the one before the last) to 1 (the last
   * one): what an `onFrame` hook draws its own work at, to stay with the entity it belongs to. It stands still while
   * the game is paused. Always 1 where the last step is drawn exactly: without `GameOptions.interpolate`, in the
   * editor's edit mode and in a Run Session.
   */
  get stepFraction(): number {
    if (this.editing || this.runtimeBridge) return 1
    return this.interpolation?.fraction ?? 1
  }

  /** Visible world height (2D camera zoom); a perspective camera does not use it. */
  get view(): number {
    return this.viewHeight
  }

  setViewHeight(value: number): void {
    // A perspective camera frames by its lens, not by a visible height.
    if (this.sceneSpace === '3d') return
    this.viewHeight = Math.min(Math.max(value, 2), 80)
    this.resize()
  }

  /**
   * The most drawing-buffer pixels per CSS pixel the game draws (`GameOptions.maxPixelRatio`), a number greater
   * than 0. Assigning it applies at once, for a quality menu or a game that adapts: the next frame uses it.
   */
  get maxPixelRatio(): number {
    return this.pixelRatioCap
  }

  set maxPixelRatio(value: number) {
    this.pixelRatioCap = value
    capPixelRatio(this.renderer, value)
    this.resize()
  }

  /** Shuts the game down completely (loop, input, GPU). */
  dispose(): void {
    this.disposed = true
    this.sceneChanges.dispose()
    this.stop()
    this.unregisterRuntimeBridge()
    this.input.dispose()
    this.pointer.dispose()
    this.resizeObserver.disconnect()
    this.ui.dispose()
    this.audio.dispose()
    this.cameraEffects.dispose()
    // Cancels both scopes, including session-scoped work no entity owns
    // (entity.destroy() below only ever reaches owned work) — ADR 0017.
    this.time.cancelAll()
    for (const entity of [...this.entities]) entity.destroy()
    this.physics.dispose()
    sceneDrainsOf(this).clear()
    this.spriteBatches.dispose()
    this.surroundings3d.dispose()
    // After the entities: their clones go with the cascade above, the
    // cached bases go here, exactly once (ADR 0019).
    this.assets.dispose()
    this.frame.dispose()
    this.readiness.disposeRenderer()
  }

  /**
   * three installs the loop once its init settled; a failed init is
   * reported by ready(), not by every loop change made before it.
   */
  private setAnimationLoop(loop: ((time: number) => void) | null): void {
    this.playing = loop !== null
    this.renderer.setAnimationLoop(loop).catch(() => {})
  }

  /**
   * Real-time playback for the Runtime Bridge: the same clock-driven loop
   * as start(), sharing the accumulator, with `onStep` told after every
   * Simulation Step so the bridge counts frames exactly as paused stepping
   * does (CA-7). No wall-clock catch-up: the first frame only seeds the
   * clock (CA-3).
   */
  private resumeRuntime(onStep: () => void): void {
    this.resetClock()
    this.setAnimationLoop((time) => this.tick(time, onStep))
  }

  /** Forgets the clock and any partial step, so the next frame runs no burst. */
  private resetClock(): void {
    this.lastTime = null
    this.stepRemainder = 0
    this.snapResidual = 0
  }

  /**
   * One animation frame (ADR 0014): the elapsed wall-clock time, times
   * `time.scale`, joins the retained remainder, and as many whole Simulation
   * Steps as it holds run — capped, with the excess dropped, so a hitch can
   * neither spiral nor play in slow motion. Not simulating: no time accrues
   * at all. The measured duration is frame-rate-snapped before it is scaled
   * (round 2 correctness) so sub-millisecond timestamp jitter at an exact
   * cadence like 60 Hz can't flip the whole-steps floor and judder 0/2/0/2.
   */
  private tick(time: number, onStep?: () => void): void {
    const measured = this.lastTime === null ? 0 : (time - this.lastTime) / 1000
    this.lastTime = time
    if (!this.simulate) {
      this.stepRemainder = 0
      this.snapResidual = 0
      this.runFrame(0)
      return
    }
    const { elapsed, residual } = snapElapsedToStep(measured, this.snapResidual)
    this.snapResidual = residual
    const { steps, remainder } = consumeSimulationSteps(this.stepRemainder, elapsed * this.time.scale)
    this.stepRemainder = remainder
    // Rounding can leave the remainder a hair below 0.
    if (this.interpolation) this.interpolation.fraction = Math.max(0, remainder / SIMULATION_STEP)
    this.runFrame(steps, onStep)
  }

  /**
   * Runs `steps` Simulation Steps back to back, then the once-per-frame
   * tail: audio activity and placements, the UI overlay and the render
   * (CA-5). A queued scene swap flushes at the very start of the frame —
   * loadSceneByName's contract — and again before every step after the
   * first (CA-4), so two steps in one frame never see the same press
   * twice or the outgoing scene once too often; a frame that runs zero
   * steps (round 2 correctness) still flushes, so it never renders/
   * audio-places the outgoing scene one frame longer than it should.
   */
  private runFrame(steps: number, onStep?: () => void): void {
    this.insideFrame = true
    try {
      this.flushPendingSceneLoad()
      if (this.simulate) {
        // The pad reports no events: read it in a frame with no step too, so a tap that ends before the next step counts.
        if (steps === 0) this.input.pollGamepad()
        // Re-read every iteration, not just once before the loop: a
        // component or host callback can set `simulate = false` mid-step,
        // and the remaining steps of this catch-up frame must not run.
        for (let index = 0; index < steps && this.simulate; index += 1) {
          // Step 0 was just flushed above; only later steps need it again.
          if (index > 0) this.flushPendingSceneLoad()
          this.simulateStep()
          onStep?.()
        }
      } else {
        // [DEVIATION 2026-09-12] The editor draws its edit-mode overlays from
        // game.onUpdate with simulate = false (Viewport.tsx), exactly as it
        // did before the fixed step: a non-simulating frame runs no step but
        // still hands the host one callback and closes the input frame.
        this.finishStep()
      }
      this.audio.setActive(this.simulate)
      // The pointer lock belongs to a playing orbit: a pause, a swap or an unload gives the cursor back.
      if (!this.orbitPlays) this.input.releasePointerLock()
      // Positional audio (CA-8): recomputed every frame, on this same pass —
      // never a second walk of `this.entities`, since `this.audio` already
      // holds direct references to whichever entities are tracked.
      this.audio.updatePlacements(
        listenerPosition(this.sceneSpace, this.camera, this.sceneProjection),
        (x, y) => this.renderPoint(x, y),
        this.sceneSpace === '3d' ? this.screenPan : undefined,
      )
      this.renderSurface()
    } finally {
      this.insideFrame = false
    }
  }

  /**
   * One Simulation Step: the pad and the mouse are read first (issue #75 CA-6, issue #181 CA-2), then
   * game.time's start-of-step pass (ADR 0017, CA-3), then the Component Update Schedule (ADR 0004) in full,
   * collisions, the scene camera and the host's callbacks, every one of
   * them handed exactly SIMULATION_STEP (CA-1); then the input frame ends.
   */
  private simulateStep(): void {
    this.input.pollGamepad()
    this.pointer.applyTouchLook(this.input)
    this.input.pollMouse()
    // A scene that waits to be shown is not simulated: only what covers the change moves (ADR 0089).
    if (this.sceneChanges.waiting) {
      advanceCameraEffects(this.cameraEffects)
      this.finishStep()
      return
    }
    this.interpolation?.stepBegins()
    advanceGameTime(this.time)
    // Existing drains advance before entity updates, so one detached during
    // this step begins on the next Simulation Step (ADR 0022).
    sceneDrainsOf(this).advance(SIMULATION_STEP)
    runSimulationStep(this, this.updateSchedules, { components: this.registry?.components, finish: () => this.finishSimulationStep() })
  }

  private finishSimulationStep(): void {
    this.updateSceneCamera(SIMULATION_STEP)
    this.interpolation?.cameraStepped()
    advanceCameraEffects(this.cameraEffects)
    this.finishStep()
    this.interpolation?.stepEnds()
    this.spriteBatches.stepped()
    this.shadows.stepped()
  }

  /** Closes a step (real or the non-simulating stand-in): host callbacks, then the input frame. */
  private finishStep(): void {
    // While a scene waits to be shown none of them runs, simulating or not.
    if (!this.sceneChanges.waiting) for (const fn of this.updateFns) fn(SIMULATION_STEP)
    this.input.endFrame()
  }

  private flushPendingSceneLoad(): void {
    this.sceneChanges.flush()
  }

  private unregisterRuntimeBridge = (): void => {
    window.removeEventListener('pagehide', this.unregisterRuntimeBridge)
    this.runtimeBridge?.unregister()
    this.runtimeBridge = null
    this.audio.setSilenced(false)
  }

  /** Records the frame of the live scene, for it to be compiled and drawn aside from the canvas (ADR 0089). */
  private async compileAhead(isLive: () => boolean): Promise<void> {
    let compiled = Promise.resolve()
    // A frame like any other to a hook: a change of scene it asks for waits for the next one.
    this.insideFrame = true
    try {
      this.renderSurface(() => {
        compiled = this.frame.compile(isLive)
      })
    } finally {
      this.insideFrame = false
    }
    await compiled
  }

  /** Whether a frame reaches three: not before ready(), nor while a scene waits to be shown, but for the one that records it. */
  private canDraw(record: (() => void) | undefined): boolean {
    return this.readiness.isReady && (record !== undefined || !this.sceneChanges.waiting)
  }

  /** Draws a frame, or with `record` only gets as far as what draws it and hands that over. */
  private renderSurface(record?: () => void): void {
    resolveTransforms(this)
    if (this.sceneProjection === 'isometric') {
      for (const entity of this.entities) {
        const projected = projectIsometric(entity.position.x, entity.position.y)
        entity.node.position.x = projected.x
        entity.node.position.y = projected.y
      }
    }
    // Before the y-sort, so the draw order follows what a hook moved; never on a frame that draws nothing.
    if (this.canDraw(record)) this.runFrameHooks()
    // Only the picture is drawn between two steps (ADR 0014): the exact places come back whatever happens in between.
    const back = 1 - this.stepFraction
    try {
      this.interpolation?.takeBack(back)
      // That took a 3D camera back too: only a 2D one still stands at the last step.
      this.drawSurface(this.sceneSpace === '3d' ? 0 : back, record)
    } finally {
      this.interpolation?.putBack()
    }
  }

  /** Draws the entities where they are now, from a camera `back` of its last step's motion behind. */
  private drawSurface(back: number, record?: () => void): void {
    if (this.renderSort === 'y') applyYSort(this.entities, sceneDrainsOf(this).participants())
    this.ui.setActive(this.simulate)
    this.ambientLight3d.sync(this.sceneSpace, this.lighting.ambient)
    this.surroundings3d.sync()
    const { shake } = this.cameraEffects.state
    const { motion } = this.cameraRig
    const offset = { x: shake.x - motion.x * back, y: shake.y - motion.y * back }
    // This offset and the pixel snap exist only while drawing (ADR 0020, ADR 0040): Anchored Pieces
    // and the render see the drawn center, then the base comes back exactly,
    // so follow smoothing never starts from its own jitter or rounding.
    const restoreBase = this.cameraRig.shake(offset, this.viewHeight, this.pixelFrame.pixels())
    try {
      anchoredPiecesOf(this.ui).place()
      // Before ready() the frame simulated, but three cannot draw yet; a scene that waits keeps the last picture.
      if (!this.canDraw(record)) return
      // Before the shadows, which make uniforms of their own for the scene's lights.
      if (this.sceneSpace === '3d') this.ambientLight3d.prepare(this.renderer, this.camera, this.frame)
      prepareForCamera(this)
      this.shadows.sync(this.renderer)
      // A recorded frame is not a drawn one: nothing the scene before left is freed for it.
      if (record) return record()
      this.frame.draw()
      const drawOverlay = this.editing ? this.drawEditOverlay : null
      if (this.sceneSpace === '3d') this.programs.frameDrawn(drawOverlay ? () => drawOverlay(this.renderer) : undefined)
      this.spriteBatches.frameDrawn()
    } finally {
      this.shadows.stills.closeFrame()
      restoreBase()
    }
  }

  /** The `onFrame` hooks: the components' in entity order, unless the editor is editing, then the host's. */
  private runFrameHooks(): void {
    if (!this.editing) {
      for (const entity of this.entities) {
        for (const component of entity.components) component.onFrame?.()
      }
    }
    for (const fn of this.frameFns) fn()
  }

  /** True while a simulating scene's camera orbits a followed entity: what the pointer lock is for. */
  private get orbitPlays(): boolean {
    return this.simulate && this.cameraRig.orbiting
  }

  private updateSceneCamera(dt: number): void {
    this.cameraRig.step(this.sceneCamera, this.followHost, dt)
  }

  private renderPoint(x: number, y: number): { x: number; y: number } {
    return this.sceneProjection === 'isometric' ? projectIsometric(x, y) : { x, y }
  }

  private resize(): void {
    const canvas = this.renderer.domElement
    const { clientWidth: w, clientHeight: h } = canvas
    if (w === 0 || h === 0) return
    this.sizeCanvas(w, h)
    let aspect = w / h
    const view = this.pixelFrame.viewport(w, h)
    // Always set: sizeCanvas() may skip the setSize that would put it back to the whole canvas.
    this.renderer.setViewport(view.x, view.y, view.width, view.height)
    if (this.resolution) {
      // Fixed resolution: the largest centered rect with its aspect (letterbox), or a whole scale of it (ADR 0040).
      aspect = this.resolution.width / this.resolution.height
      this.renderer.setScissor(view.x, view.y, view.width, view.height)
    }
    this.cameraRig.fit(aspect, this.viewHeight)
    layoutCameraEffects(this.cameraEffects, view)
  }

  /**
   * Calls setSize only when the size or the pixel ratio changed (issue #407):
   * it resets the drawing buffer even at the same size, and a smooth zoom
   * comes through resize() every frame. Known limit: the pixel ratio is the
   * one of the start or of the last `maxPixelRatio` assigned, so a
   * `devicePixelRatio` that changes while the game is open (a window moved to
   * another monitor) is not followed until the next assignment.
   */
  private sizeCanvas(width: number, height: number): void {
    const pixelRatio = this.renderer.getPixelRatio()
    const last = this.canvasSize
    if (width === last.width && height === last.height && pixelRatio === last.pixelRatio) return
    this.renderer.setSize(width, height, false)
    this.canvasSize = { width, height, pixelRatio }
  }
}
