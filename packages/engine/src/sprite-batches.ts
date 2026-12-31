import * as THREE from 'three/webgpu'
import type { TextureOutcome } from './assets/asset-loader.js'
import type { Game } from './game.js'
import type { ScenePrograms } from './scene-programs.js'
import {
  SpriteBatch, spriteBatchKeyId, spriteGeometry, type SpriteBatchInstance, type SpriteBatchKey, type SpriteBatchShape, type SpriteBatchTextures,
} from './sprite-batch.js'
import { TransparentDrawCollector, type FrameDrawable } from './sprite-draw-collector.js'
import { compareTransparentDraws, forEachSpriteRun, type SpriteRunVisitor } from './sprite-runs.js'

/** Where an instance reads its map's UV transform: an AnimatedSprite's sheet clone. */
export interface SpriteUvSource {
  readonly offset: THREE.Vector2
  readonly repeat: THREE.Vector2
}

export type SpriteAnchor = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicNodeMaterial>

/** Where an instance sits: its key, that key's batch and its slot there. */
export interface SpriteBatchSeat {
  key: SpriteBatchKey
  batch: SpriteBatch
  slot: number
}

/**
 * One sprite inside a Sprite Batch. Its `anchor` is a hidden mesh placed
 * exactly where the sprite's own mesh would be — same parent, transform,
 * shape geometry and creation order — so draw order, y-sort and the world
 * matrix come out as before; the anchor itself is never drawn.
 */
export class SpriteInstance implements SpriteBatchInstance {
  /** Linear RGB tint, what the per-sprite path writes into its material color. */
  readonly color = new THREE.Color(1, 1, 1)
  /** Identity until an AnimatedSprite points it at its current sheet's clone. */
  uvSource: SpriteUvSource = { offset: new THREE.Vector2(0, 0), repeat: new THREE.Vector2(1, 1) }
  readonly modelView = new THREE.Matrix4()
  /**
   * For an AnimatedSprite: the sheet its key was last chosen for and whether
   * that sheet had failed, so a frame on the same sheet skips the move.
   */
  shownSheet = -1
  shownSheetFailed = false

  constructor(
    readonly anchor: SpriteAnchor,
    private readonly owner: SpriteBatches,
    public seat: SpriteBatchSeat,
  ) {}

  get key(): SpriteBatchKey {
    return this.seat.key
  }

  get uvRepeat(): THREE.Vector2 {
    return this.uvSource.repeat
  }

  get uvOffset(): THREE.Vector2 {
    return this.uvSource.offset
  }

  /** Moves to the batch of `key` (a shape change, a failed texture, another sheet); a no-op for the same key. */
  moveTo(key: SpriteBatchKey): void {
    this.owner.move(this, key)
  }

  /** Frees the slot and removes the anchor: the sprite was destroyed. */
  release(): void {
    this.owner.detach(this)
  }
}

/** A batch while `game.assets.prepare()` works on it. */
export interface PreparingSpriteBatch {
  /** The mesh to compile the batch's shader with. */
  readonly mesh: THREE.InstancedMesh
  /** The key's texture, to upload; null for an untextured key. */
  readonly texture: THREE.Texture | null
  /** Gives back the slot that kept the batch in use meanwhile. */
  done(): void
}

/** A key's texture in the hands of something that draws it on a mesh of its own. */
export interface SpriteTextureHold {
  /** Shared with everything that shows the key's art: read and drawn, never written nor disposed. Null for an untextured key. */
  readonly texture: THREE.Texture | null
  /** When the texture settled; null for an untextured or bare key. */
  readonly settled: Promise<TextureOutcome> | null
  /** Gives the texture back; a second call does nothing. */
  release(): void
}

type SpriteDrawable = FrameDrawable<SpriteBatch, SpriteInstance>

/**
 * The Simulation Steps a scene that replaced another runs before what only
 * the old one used is freed. An emitter whose first particle comes in one of
 * them still finds its shader compiled.
 */
export const REPLACED_SCENE_STEPS = 60

const anchors = new WeakMap<THREE.Object3D, SpriteInstance>()

/** The batch instance whose hidden anchor this is; undefined for an ordinary mesh. */
export function spriteInstanceOf(object: THREE.Object3D | undefined): SpriteInstance | undefined {
  return object ? anchors.get(object) : undefined
}

/**
 * A Game's Sprite Batches (ADR 0024): one SpriteBatch per key, the hidden
 * anchors of every batched sprite, and the per-frame pass that orders the
 * frame like three would, groups runs and draws each through one instanced
 * mesh. Scene-scoped: unload() releases everything (ADR 0011) but the
 * batches `game.assets.prepare()` made, which wait for the scene that draws
 * them until releaseIdle() or dispose(), and those whose texture something
 * that outlives the scene still holds.
 *
 * When a scene replaces another (beginReplacement()), nothing is released at
 * unload(): the batches, their run meshes and the materials given to
 * retire() wait until the new scene has drawn and run REPLACED_SCENE_STEPS.
 * It takes the batches it shows by their key, and three gives its materials
 * the programs those of the old scene keep alive, so what both scenes show
 * is neither uploaded nor compiled again (issue #410). The programs of a 3D
 * scene wait by a rule of their own, which runs at the same moments
 * (ScenePrograms).
 */
export class SpriteBatches {
  /** Whether sprites readied from now on batch: the scene's `render.batch !== false`. */
  enabled = true
  private readonly batches = new Map<string, SpriteBatch>()
  private readonly geometries = new Map<SpriteBatchShape, THREE.BufferGeometry>()
  private readonly live = new Set<SpriteInstance>()
  /** While what a replaced scene used waits to be freed: how far the scene after it got, and whether the old one is still unloading. */
  private replacement: { steps: number; hasDrawn: boolean; isUnloading: boolean } | null = null
  /** The replaced scene's own materials, which only keep their programs alive now. */
  private readonly retired: THREE.Material[] = []
  private readonly root = new THREE.Group()
  /** Under root, one Group per non-zero group order, so a run keeps its sprites' Group renderOrder. */
  private readonly groups = new Map<number, THREE.Group>()
  private readonly collector: TransparentDrawCollector<SpriteBatch, SpriteInstance>
  // Per-frame state, reused every frame: the camera, the next renderOrder to
  // pin, and the non-sprite renderables whose renderOrder is pinned.
  private camera: THREE.Camera = new THREE.Camera()
  private nextOrder = 0
  private readonly pinned: THREE.Object3D[] = []
  private readonly pinnedOrders: number[] = []
  private pinnedScene: THREE.Scene | null = null
  private sceneAutoUpdate = true
  private readonly visitor: SpriteRunVisitor<SpriteBatch, SpriteDrawable> = {
    run: (batch, start, end) => this.drawRun(batch, start, end),
    other: (item) => this.pin(item.object),
  }

  constructor(private readonly textures: SpriteBatchTextures, private readonly programs?: ScenePrograms) {
    this.root.name = 'waica:sprite-batches'
    this.collector = new TransparentDrawCollector<SpriteBatch, SpriteInstance>(
      {
        instanceOf: (object) => {
          const instance = anchors.get(object)
          return instance && this.live.has(instance) ? instance : undefined
        },
        keyOf: (instance) => instance.seat.batch,
      },
      this.root,
    )
  }

  /** A new batched sprite in the key's batch; the caller parents its hidden anchor. */
  attach(key: SpriteBatchKey): SpriteInstance {
    const batch = this.batchFor(key)
    const anchor: SpriteAnchor = new THREE.Mesh(this.geometryFor(key.shape), batch.material)
    // Never drawn and never read for visibility: a batched sprite shows or
    // hides through its entity's node (README "Sprite Batches").
    anchor.visible = false
    const instance = new SpriteInstance(anchor, this, { key, batch, slot: batch.join() })
    anchors.set(anchor, instance)
    this.live.add(instance)
    return instance
  }

  /** When the key's texture settled; null for an untextured or bare entry. */
  settled(key: SpriteBatchKey): Promise<TextureOutcome> | null {
    return this.batchFor(key).settled
  }

  /** The key's batch, kept from now on past its scene, with a slot taken until `done()`. */
  prepare(key: SpriteBatchKey): PreparingSpriteBatch {
    const batch = this.batchFor(key)
    const mesh = batch.prepare()
    const slot = batch.join()
    return { mesh, texture: batch.material.map, done: () => batch.leave(slot) }
  }

  /**
   * The key's texture for something that draws it on a mesh of its own (a
   * sprite with batching off, a Tilemap, an emitter's particles), so that it
   * shares one upload with the key's batched sprites and every other hold. It
   * counts as a member of the key's batch until `release()`.
   */
  hold(key: SpriteBatchKey): SpriteTextureHold {
    const batch = this.batchFor(key)
    const slot = batch.join()
    let isHeld = true
    const release = (): void => {
      if (!isHeld) return
      isHeld = false
      batch.leave(slot)
      this.disposeUnused(batch)
    }
    return { texture: batch.material.map, settled: batch.settled, release }
  }

  /** How many textures of `url` are held by batches with no member: nothing draws them. */
  idleClones(url: string): number {
    return this.idleBatches(url).length
  }

  /** Releases the batches of `url` with no member, prepared or not. */
  releaseIdle(url: string): void {
    for (const [id, batch] of this.idleBatches(url)) {
      batch.dispose()
      this.batches.delete(id)
    }
  }

  move(instance: SpriteInstance, key: SpriteBatchKey): void {
    if (spriteBatchKeyId(key) === spriteBatchKeyId(instance.key)) return
    instance.seat.batch.leave(instance.seat.slot)
    const batch = this.batchFor(key)
    instance.seat = { key, batch, slot: batch.join() }
    instance.anchor.material = batch.material
    instance.anchor.geometry = this.geometryFor(key.shape)
  }

  detach(instance: SpriteInstance): void {
    if (!this.live.delete(instance)) return
    instance.seat.batch.leave(instance.seat.slot)
    instance.anchor.removeFromParent()
    anchors.delete(instance.anchor)
  }

  /**
   * The frame pass, right before `renderer.render`: orders every transparent
   * renderable as three would, draws each run of same-key sprites through one
   * instanced mesh, and pins that order with renderOrder. Returns what undoes
   * the temporary renderOrder of the non-sprite renderables after the render.
   */
  prepareFrame(scene: THREE.Scene, camera: THREE.Camera): () => void {
    if (this.live.size === 0) {
      this.root.removeFromParent()
      return this.unpin
    }
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    this.collector.collect(scene, camera)
    const drawables = this.collector.drawables.sort(compareTransparentDraws)
    this.camera = camera
    this.nextOrder = 0
    for (const batch of this.batches.values()) batch.beginFrame()
    forEachSpriteRun(drawables, this.visitor)
    for (const batch of this.batches.values()) batch.detachUndrawn()
    if (this.root.parent !== scene) scene.add(this.root)
    // Matrices are current: three's own update would recompute the same.
    this.pinnedScene = scene
    this.sceneAutoUpdate = scene.matrixWorldAutoUpdate
    scene.matrixWorldAutoUpdate = false
    return this.unpin
  }

  /** Runs `render` with this frame's runs drawn and the draw order pinned, then undoes the pin. */
  drawFrame(scene: THREE.Scene, camera: THREE.Camera, render: () => void): void {
    const restore = this.prepareFrame(scene, camera)
    try {
      render()
    } finally {
      restore()
    }
  }

  /**
   * The live scene is about to be unloaded for another to take its place:
   * until endUnloading(), nothing it lets go of is freed. What an earlier replacement still keeps
   * goes now, so that no more than two scenes are in memory, unless the live
   * scene never drew: it put nothing on the GPU, and the next one may still
   * show what waits.
   */
  beginReplacement(): void {
    if (this.replacement?.hasDrawn) this.sweep()
    this.replacement = { steps: 0, hasDrawn: false, isUnloading: true }
  }

  /** The replaced scene was unloaded: from now on an unload() frees everything again. */
  endUnloading(): void {
    if (this.replacement) this.replacement.isUnloading = false
  }

  /** The scene that was to replace another failed to load, or that one to unload: what waited for it goes now. */
  abandonReplacement(): void {
    if (this.replacement) this.sweep()
  }

  /**
   * Disposes the material a destroyed component drew its own mesh with; that
   * of a scene being replaced, with what waits for the next one. Only those
   * wait: in a paused game or the editor no step runs, and what is destroyed
   * there would pile up.
   */
  retire(material: THREE.Material): void {
    if (this.replacement?.isUnloading) this.retired.push(material)
    else material.dispose()
  }

  /** One Simulation Step ran. */
  stepped(): void {
    if (this.replacement) this.replacement.steps += 1
  }

  /** One frame was drawn: frees what the replaced scene left once the live one has run REPLACED_SCENE_STEPS. */
  frameDrawn(): void {
    if (!this.replacement) return
    this.replacement.hasDrawn = true
    if (this.replacement.steps >= REPLACED_SCENE_STEPS) this.sweep()
  }

  /**
   * Ends the scene, with batching on again for the next one: releases every
   * geometry, run mesh and batch but the prepared and the held ones, together
   * with whatever an earlier replacement kept. In a replacement, the run
   * meshes and the batches wait instead (beginReplacement()).
   */
  unload(): void {
    for (const instance of [...this.live]) instance.release()
    for (const batch of this.batches.values()) batch.endScene()
    if (!this.replacement?.isUnloading) {
      this.sweep()
      this.programs?.releaseAll()
    }
    for (const geometry of this.geometries.values()) geometry.dispose()
    this.geometries.clear()
    for (const group of this.groups.values()) group.removeFromParent()
    this.groups.clear()
    this.root.removeFromParent()
    this.enabled = true
  }

  /** Releases everything, the prepared and the held batches included: the Game is gone. */
  dispose(): void {
    this.unload()
    for (const batch of this.batches.values()) batch.dispose()
    this.batches.clear()
  }

  /** Frees what waited for a scene, but what the live one uses: the batches it holds or has drawn, and the run meshes it has drawn with. */
  private sweep(): void {
    this.replacement = null
    for (const material of this.retired.splice(0)) material.dispose()
    for (const batch of this.batches.values()) {
      batch.disposeUnusedRuns()
      this.disposeUnused(batch)
    }
    // After the materials, which are uses of their programs.
    this.programs?.sweep()
  }

  /**
   * Frees a batch whose last hold is gone if holds were its only use. One
   * that drew sprites waits for the next ones until its scene goes, a
   * prepared one until it is released, and those a scene being replaced lets
   * go of for sweep(). As in retire(), only those: what the live scene lets
   * go of goes at once.
   */
  private disposeUnused(batch: SpriteBatch): void {
    if (this.replacement?.isUnloading || batch.size > 0 || batch.hasDrawn || batch.isPrepared) return
    const id = spriteBatchKeyId(batch.key)
    // dispose() may have freed it already, and the key may have a new batch since.
    if (this.batches.get(id) !== batch) return
    batch.dispose()
    this.batches.delete(id)
  }

  /** The batches of `url` with no member, by id. */
  private idleBatches(url: string): [string, SpriteBatch][] {
    return [...this.batches].filter(([, { key, size }]) => key.texture === url && size === 0)
  }

  private batchFor(key: SpriteBatchKey): SpriteBatch {
    const id = spriteBatchKeyId(key)
    const existing = this.batches.get(id)
    if (existing) return existing
    const created = new SpriteBatch(key, this.textures, this.geometryFor(key.shape))
    this.batches.set(id, created)
    return created
  }

  private geometryFor(shape: SpriteBatchShape): THREE.BufferGeometry {
    const existing = this.geometries.get(shape)
    if (existing) return existing
    const created = spriteGeometry(shape)
    this.geometries.set(shape, created)
    return created
  }

  /** Draws the frame's run `start`..`end` of `batch` through its next pooled run mesh, in its Group order. */
  private drawRun(batch: SpriteBatch, start: number, end: number): void {
    const drawables = this.collector.drawables
    const run = batch.nextRun(end - start)
    for (let index = start; index < end; index += 1) run.write(index - start, this.placed(drawables[index]?.instance))
    run.commit(end - start)
    run.mesh.renderOrder = this.nextOrder
    this.nextOrder += 1
    const group = this.groupFor(drawables[start]?.groupOrder ?? 0)
    if (run.mesh.parent !== group) group.add(run.mesh)
  }

  /** Pins a non-sprite renderable's renderOrder to its place in the frame, until unpin. */
  private pin(object: THREE.Object3D): void {
    this.pinned.push(object)
    this.pinnedOrders.push(object.renderOrder)
    object.renderOrder = this.nextOrder
    this.nextOrder += 1
  }

  /** After the render: every pinned renderOrder back, and the scene's own matrix updates. */
  private readonly unpin = (): void => {
    for (const [index, object] of this.pinned.entries()) object.renderOrder = this.pinnedOrders[index] ?? object.renderOrder
    this.pinned.length = 0
    this.pinnedOrders.length = 0
    if (this.pinnedScene) this.pinnedScene.matrixWorldAutoUpdate = this.sceneAutoUpdate
    this.pinnedScene = null
  }

  /** The Group a run of `groupOrder` hangs from: three reads its renderOrder as the run's group order. */
  private groupFor(groupOrder: number): THREE.Object3D {
    if (groupOrder === 0) return this.root
    const existing = this.groups.get(groupOrder)
    if (existing) return existing
    const group = new THREE.Group()
    group.renderOrder = groupOrder
    this.root.add(group)
    this.groups.set(groupOrder, group)
    return group
  }

  /** The instance with its view × world computed exactly as three computes `modelViewMatrix`. */
  private placed(instance: SpriteInstance | null | undefined): SpriteInstance {
    if (!instance) throw new Error('a Sprite Batch run holds only sprites')
    instance.modelView.multiplyMatrices(this.camera.matrixWorldInverse, instance.anchor.matrixWorld)
    return instance
  }
}

const registry = new WeakMap<Game, SpriteBatches>()

/** Internal: the Game creates its batches here at construction, findable by its sprites. */
export function createSpriteBatches(game: Game, textures: SpriteBatchTextures, programs?: ScenePrograms): SpriteBatches {
  const batches = new SpriteBatches(textures, programs)
  registry.set(game, batches)
  return batches
}

/** A Game's Sprite Batches; undefined for anything that is not a constructed Game (a test stub). */
export function spriteBatchesOf(game: Game): SpriteBatches | undefined {
  return registry.get(game)
}
