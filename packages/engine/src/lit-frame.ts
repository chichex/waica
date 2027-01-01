import * as THREE from 'three/webgpu'
import { isPerspectiveCamera } from './camera-projection.js'
import { CompileQueue } from './compile-queue.js'
import { canResolvePostDepth } from './frame-depth-of-field.js'
import { FrameOcclusion } from './frame-occlusion.js'
import { drawAhead, giveBackContext, recordRenders, type EarlierDraw, type FrameStep } from './frame-passes.js'
import type { Game } from './game.js'
import type { GameResolution } from './game-options.js'
import { LightMap } from './light-map.js'
import { buildOccluderGrid } from './occluder-grid.js'
import { occluderSignature, occluderSources } from './occluder-sources.js'
import { PostPass } from './post-pass.js'
import { EMISSIVE_LAYER } from './render-layers.js'
import { drawLikeCanvas } from './render-output.js'
import { sceneDrainsOf } from './scene-drains.js'
import { SceneFog3d } from './scene-fog-3d.js'
import { ambientIsFull, ambientMultiplier } from './scene-lighting.js'
import type { SpriteBatchKey } from './sprite-batch.js'
import type { PreparingSpriteBatch, SpriteBatches } from './sprite-batches.js'

/** What a frame is drawn with besides the Game's public state: its renderer and Sprite Batches. */
export interface FrameSurface {
  readonly game: Game
  readonly renderer: THREE.WebGPURenderer
  readonly spriteBatches: SpriteBatches
  /** The fixed internal resolution, null to fill the canvas. */
  readonly resolution: GameResolution | null
  /** Whether the canvas has MSAA, which the Post Effects' target matches. */
  readonly antialias: boolean
}

/** Layer 0 alone: every drawable that is not Emissive. */
const LIT_MASK = 1
const EMISSIVE_MASK = 1 << EMISSIVE_LAYER

/**
 * Draws one frame (issue #78, ADR 0026). Off path (B4): an unlit scene with
 * no Post Effect is one render straight into the canvas, exactly as before,
 * and drawing it builds nothing here. Lit: the scene without its Emissive
 * drawables, then the light-map multiplied over it, then the Emissive
 * drawables. With a Post Effect, all of that goes into a target drawn like the
 * canvas and one pass writes it to the canvas. A pixel-perfect scene under a
 * fixed resolution (ADR 0040) takes that same way through a target of the
 * resolution's size without MSAA, so the pass scales the low-resolution
 * frame onto the canvas's whole-scale viewport. A 3D scene in high dynamic
 * range (issue #434) takes it through a half-float target. One with an ambient
 * occlusion (issue #451) computes it right before it is drawn, wherever that
 * is, and needs no target or pass for the frame itself. A fog (issue #476) is
 * drawn by the materials of the scene, so it is put on it before all of that.
 *
 * It also readies a Sprite Batch before its first frame (`prepare()`, issue
 * #409), because it knows every target a frame may go through: it builds the
 * passes of those targets even if no scene ever draws through them, takes
 * one batch at a time, and `dispose()` ends whatever is still in the queue.
 * A 3D scene compiled before it is shown (`compile()`, ADR 0089) waits in
 * that same queue.
 */
export class FrameComposer {
  private lightMap: LightMap | null = null
  private postPass: PostPass | null = null
  /** The pixel-perfect frame's pass: the Post Effects' own, over a target without MSAA. */
  private pixelPass: PostPass | null = null
  /** The pass of a 3D scene in high dynamic range, over a half-float target. */
  private hdrPass: PostPass | null = null
  /** A separate variant so a frame with no depth of field keeps its target and shaders. */
  private focused: { pass: PostPass; hdr: boolean } | null = null
  /** What shades the corners of a 3D scene, built the first time a frame has an ambient occlusion. */
  private occlusion: FrameOcclusion | null = null
  private readonly fog: SceneFog3d
  private readonly size = new THREE.Vector2()
  private readonly viewport = new THREE.Vector4()
  /** What compile() is recording; null while frames are drawn. */
  private recording: { readonly steps: FrameStep[]; readonly earlier: EarlierDraw[] } | null = null
  private readonly queue = new CompileQueue()
  private disposed = false

  constructor(private readonly surface: FrameSurface) {
    this.fog = new SceneFog3d(surface.game.scene)
  }

  /**
   * Leaves the batch of `key` ready to draw (`game.assets.prepare()`): its
   * texture uploaded and its shader compiled for every target a 2D frame
   * draws sprites into. One key at a time: three keeps the state of a compile
   * on the renderer, so a second one started before the first settled breaks
   * both. The batch counts as in use from this call until it settles.
   */
  prepare(key: SpriteBatchKey): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const batch = this.surface.spriteBatches.prepare(key)
    return this.queue.add(() => this.prepareBatch(batch).finally(() => batch.done()))
  }

  /**
   * Compiles, and draws aside, what draw() would draw now, touching the canvas not at all: its renders are recorded in
   * this very call and then, after what is queued, compiled one at a time, and what compileAsync leaves out drawn aside
   * (ADR 0089).
   * It stops once `isLive` is false.
   */
  compile(isLive: () => boolean): Promise<void> {
    const { renderer, game } = this.surface
    const recorded = { steps: [] as FrameStep[], earlier: [] as EarlierDraw[] }
    this.recording = recorded
    try {
      recordRenders(renderer, recorded.steps, () => this.draw())
    } finally {
      this.recording = null
    }
    return this.queue.add(() => drawAhead({
      renderer,
      scene: game.scene,
      ...recorded,
      isLive: () => !this.disposed && isLive(),
      closed: this.queue.closed,
      offscreen: () => this.offscreen(),
    }))
  }

  /** Starts `compile` in this very call, and the next prepare() waits for it; does nothing while one is under way, since a compile cannot start before another settles. */
  compileNow(compile: () => Promise<void>): void {
    this.queue.now(compile)
  }

  draw(): void {
    // Between two frames of a compile three leaves that compile's target bound, and a scene's compile holds its context.
    this.surface.renderer.setRenderTarget(null)
    giveBackContext(this.surface.renderer)
    // Full Ambient Light: the light-map would be 1 everywhere, so nothing to multiply.
    // A 3D scene never builds one: its lights are three's own (ADR 0027).
    const { game } = this.surface
    this.fog.sync(game.lighting.fog)
    // After the fog, which they draw too, and before the occlusion and the picture.
    if (game.space === '3d') this.drawBeforePicture()
    const lit = game.space === '2d' && game.lighting.active && !ambientIsFull(game.lighting)
    const lowResolution = game.pixelFrame.lowResolution
    const post = game.post.active || lowResolution
    const focused = this.focusedPass()
    if (!lit && !post) {
      this.clearLetterbox()
      this.drawScene()
      return
    }
    const { width, height } = this.frameSize()
    if (!post) {
      this.clearLetterbox()
      this.drawLit(width, height)
      return
    }
    const pass = focused ?? (game.post.hdr ? this.highRangePass() : this.passFor(lowResolution))
    this.drawThroughPost(pass, { width, height }, lit)
  }

  dispose(): void {
    this.disposed = true
    this.queue.dispose()
    this.lightMap?.dispose()
    this.lightMap = null
    this.occlusion?.dispose()
    this.occlusion = null
    for (const pass of [this.postPass, this.pixelPass, this.hdrPass]) pass?.dispose()
    this.postPass = null
    this.pixelPass = null
    this.hdrPass = null
    this.releaseFocusedPass()
  }

  /** What the drains draw before the picture reads it, as the reflections. */
  private drawBeforePicture(): void {
    for (const earlier of sceneDrainsOf(this.surface.game).drawsBeforePicture(this.surface.renderer)) {
      // A recorded frame compiles and draws it later, once the shadow maps it reads are drawn.
      if (this.recording) this.recording.earlier.push(earlier)
      else earlier.draw()
    }
  }

  /** A new target drawn like the canvas, at the frame's size, for a draw that must not reach it; whoever asks disposes it. */
  private offscreen(): THREE.RenderTarget {
    const { width, height } = this.frameSize()
    return drawLikeCanvas(new THREE.RenderTarget(width, height, { samples: this.canvasSamples }))
  }

  private async prepareBatch({ mesh, texture }: PreparingSpriteBatch): Promise<void> {
    if (this.disposed) return
    if (texture) this.surface.renderer.initTexture(texture)
    // The Post Effects' target and, under a fixed resolution, the pixel-perfect one: a scene may turn either on later.
    const passes = this.surface.resolution ? [this.passFor(false), this.passFor(true)] : [this.passFor(false)]
    for (const target of [null, ...passes.map((pass) => pass.target)]) await this.compileFor(target, mesh)
  }

  /** Compiles `mesh` for a frame drawn into `target` (null: the canvas); ends quietly if the Game is disposed meanwhile. */
  private async compileFor(target: THREE.RenderTarget | null, mesh: THREE.InstancedMesh): Promise<void> {
    if (this.disposed) return
    try {
      // A disposed renderer may never settle its compile.
      await Promise.race([this.startCompile(target, mesh), this.queue.closed])
    } catch (error: unknown) {
      if (!this.disposed) throw error
    } finally {
      // three binds the compile's own target again when it settles.
      this.surface.renderer.setRenderTarget(null)
    }
  }

  /** three reads the target and what to compile before `compileAsync` returns, so the canvas is bound again at once. */
  private startCompile(target: THREE.RenderTarget | null, mesh: THREE.InstancedMesh): Promise<void> {
    const { renderer, game } = this.surface
    renderer.setRenderTarget(target)
    try {
      return renderer.compileAsync(mesh, game.cameraRig.orthographic, game.scene)
    } finally {
      renderer.setRenderTarget(null)
    }
  }

  /** The pass a frame goes through, built on first use: a pixel-perfect one never has MSAA, the Post Effects' has the canvas's. */
  private passFor(lowResolution: boolean): PostPass {
    if (lowResolution) return (this.pixelPass ??= new PostPass({ samples: 0 }))
    return (this.postPass ??= new PostPass({ samples: this.canvasSamples }))
  }

  /** The high dynamic range pass, built on first use; prepare() never compiles for it, because only 3D scenes have it and they draw no sprite. */
  private highRangePass(): PostPass {
    return (this.hdrPass ??= new PostPass({ samples: this.canvasSamples, hdr: true }))
  }

  private focusedPass(): PostPass | null {
    const { game } = this.surface
    const { camera, post: { depthOfField, hdr } } = game
    if (!depthOfField?.maxRadius || !isPerspectiveCamera(camera)) {
      this.releaseFocusedPass()
      return null
    }
    if (this.focused?.hdr !== hdr) {
      this.releaseFocusedPass()
      const samples = canResolvePostDepth(this.surface.renderer) ? this.canvasSamples : 0
      this.focused = { pass: new PostPass({ hdr, samples, readableDepth: true }), hdr }
    }
    const { maxRadius, focusDistance } = depthOfField
    const { near, far } = camera
    const distance = focusDistance ?? game.cameraRig.drawnLookDistance(game.stepFraction)
    this.focused.pass.focus({ near, far, distance, maxRadius })
    return this.focused.pass
  }

  private releaseFocusedPass(): void {
    this.focused?.pass.dispose()
    this.focused = null
  }

  /** The canvas's MSAA samples. */
  private get canvasSamples(): number {
    return this.surface.antialias ? 4 : 0
  }

  /** The light-map's (and the Post Effects') size: the internal resolution, else the drawing buffer (B2). */
  private frameSize(): { width: number; height: number } {
    const { renderer, resolution } = this.surface
    if (resolution) return { width: Math.max(1, Math.round(resolution.width)), height: Math.max(1, Math.round(resolution.height)) }
    renderer.getDrawingBufferSize(this.size)
    return { width: Math.max(1, this.size.x), height: Math.max(1, this.size.y) }
  }

  /**
   * The size in pixels the scene is drawn at now: the bound target's or, straight on the canvas, the viewport's, which
   * under a fixed resolution is its letterbox and not that resolution. Floored as three floors it.
   */
  private drawnSize(): { width: number; height: number } {
    const { renderer } = this.surface
    const target = renderer.getRenderTarget()
    if (target) return { width: target.width, height: target.height }
    const { z, w } = renderer.getViewport(this.viewport).multiplyScalar(renderer.getPixelRatio()).floor()
    return { width: Math.max(1, z), height: Math.max(1, w) }
  }

  /** Letterbox bars: clear the whole canvas, then render inside the scissor. */
  private clearLetterbox(): void {
    const { renderer, resolution } = this.surface
    if (!resolution) return
    renderer.setScissorTest(false)
    renderer.setClearColor(0x000000, 1)
    renderer.clear(true, false, false)
    renderer.setScissorTest(true)
  }

  /** The scene through its Sprite Batches (ADR 0024), for the camera's current layers. */
  private drawScene(): void {
    const { spriteBatches, renderer } = this.surface
    const { scene, camera, space } = this.surface.game
    const render = (): void => renderer.render(scene, camera)
    // A 3D scene has no sprites to batch: it draws straight, the depth buffer ordering it.
    if (space === '3d') this.drawOccluded(render)
    else spriteBatches.drawFrame(scene, camera, render)
  }

  /**
   * Runs `render`, the scene's, with its ambient occlusion computed first, if it has one that shows. The letterbox bars
   * are already clear by then, with the canvas still bound (`clearLetterbox`): `overLetterbox` would not do for the
   * scene itself, whose own background would fill them.
   */
  private drawOccluded(render: () => void): void {
    const { renderer, game } = this.surface
    const effect = game.post.ambientOcclusion
    if (!effect || effect.intensity === 0 || effect.radius === 0) {
      render()
      return
    }
    const occlusion = (this.occlusion ??= new FrameOcclusion(renderer))
    const view = { scene: game.scene, camera: game.camera, ...this.drawnSize() }
    const compute = (): void => occlusion.compute(view, effect)
    // It draws with a function of its own for each object, which compileAsync ignores: a recorded frame draws it later.
    if (this.recording) this.recording.steps.push(compute)
    else compute()
    occlusion.shade(render)
  }

  /** The scene for one layer mask, restoring the camera's own mask after. */
  private drawLayers(mask: number): void {
    const layers = this.surface.game.camera.layers
    const own = layers.mask
    layers.mask = mask
    try {
      this.drawScene()
    } finally {
      layers.mask = own
    }
  }

  /** Scene, light-map, Emissive drawables, into whatever target is bound now. */
  private drawLit(width: number, height: number): void {
    this.drawLayers(LIT_MASK)
    this.composeLight(width, height)
  }

  private composeLight(width: number, height: number): void {
    const { renderer } = this.surface
    const { scene, camera, lighting } = this.surface.game
    this.lightMap ??= new LightMap()
    this.lightMap.render(renderer, camera, {
      width,
      height,
      ambient: ambientMultiplier(lighting),
      lights: lighting.lights,
      projection: this.surface.game.projection,
      occluderRevision: occluderSignature(this.surface.game),
      occluders: () => buildOccluderGrid(occluderSources(this.surface.game.entities)),
    })
    const autoClear = renderer.autoClear
    const background = scene.background
    renderer.autoClear = false
    scene.background = null
    try {
      this.lightMap.multiplyOver(renderer)
      this.drawLayers(EMISSIVE_MASK)
    } finally {
      renderer.autoClear = autoClear
      scene.background = background
    }
  }

  /** The frame into `pass`'s canvas-like target, then one pass to the canvas (CA-11), with the Post Effects or none. */
  private drawThroughPost(pass: PostPass, { width, height }: { width: number; height: number }, lit: boolean): void {
    const { renderer } = this.surface
    const { post } = this.surface.game
    pass.resize(width, height)
    // The target stores what the canvas would, so the scene's own (canvas) background clears it.
    renderer.setRenderTarget(pass.target)
    try {
      if (lit) this.drawLit(width, height)
      else this.drawScene()
    } finally {
      renderer.setRenderTarget(null)
    }
    this.overLetterbox(() => pass.draw(renderer, post))
  }

  /**
   * Runs a canvas draw whose own render pass clears the letterbox bars: the scissor off and a black clear, so that
   * pass clears the whole canvas before drawing inside the viewport. A bare clear() right after a render target's
   * pass would not do on WebGL2, where three clears the canvas into whatever framebuffer is still bound: it would
   * wipe the target just drawn and leave the canvas as it was.
   */
  private overLetterbox(draw: () => void): void {
    const { renderer, resolution } = this.surface
    if (!resolution) {
      draw()
      return
    }
    renderer.setScissorTest(false)
    renderer.setClearColor(0x000000, 1)
    try {
      draw()
    } finally {
      renderer.setScissorTest(true)
    }
  }
}
