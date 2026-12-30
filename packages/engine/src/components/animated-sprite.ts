import * as THREE from 'three/webgpu'
import { Component, type ComponentSpace } from '../component.js'
import { ClipPlayer, type ClipDef } from '../animation/clip-player.js'
import type { ClipTarget } from '../animation/clip-target.js'
import { frameScale, locateFrame, sheetCell, type SheetCell, type SheetDef } from '../animation/sheet.js'
import type { YSortParticipant } from '../render-sort.js'
import { spritePlacement } from '../sprite-placement.js'
import { reportRejection } from '../report-rejection.js'
import type { SpriteBatchKey } from '../sprite-batch.js'
import {
  spriteBatchesOf,
  spriteInstanceOf,
  type SpriteInstance,
  type SpriteTextureHold,
} from '../sprite-batches.js'
import { setEmissive, TRANSPARENT_TEXEL_ALPHA } from '../render-layers.js'
import { quadGeometry, writeQuadUvs } from '../tall-tile-drawables.js'

/** Where a frame on a failed sheet draws: the flat (white) untextured quad. */
const UNTEXTURED: SpriteBatchKey = { texture: null, pixelArt: false, shape: 'rectangle' }

type SpriteMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial | THREE.MeshBasicNodeMaterial>

const clampAnchor = (value: number): number => Math.min(1, Math.max(0, value))

/**
 * Sprite animated from one or more spritesheets. The main sheet is the
 * top-level texture/cols/rows (or explicit cells); extraSheets append after
 * it, and clip frames index the sheets consecutively (sheet 0 owns 0..n0-1,
 * sheet 1 the next n1, …). Every sprite of a sheet draws the one texture its
 * Sprite Batch has (ADR 0024); the frame is each sprite's own, cut by its
 * instance or, with batching off, by its quad's UVs. On sheets with explicit
 * cells the frames vary in pixel size, so the quad rescales per frame,
 * anchored bottom-center — width/height size the sheet's largest frame and
 * smaller ones keep their feet planted.
 */
export class AnimatedSprite extends Component implements YSortParticipant, ClipTarget {
  static override componentName = 'AnimatedSprite'
  static override space: ComponentSpace = '2d'
  static override updateAfter: readonly string[] = ['StateMachine']
  static override params = {
    offsetX: { label: 'x offset' },
    offsetY: { label: 'y offset' },
    anchorX: { label: 'x anchor', min: 0, max: 1, step: 0.25 },
    anchorY: { label: 'y anchor', min: 0, max: 1, step: 0.25 },
    layer: { label: 'layer', min: -5, max: 5, step: 1 },
    emissive: { label: 'emissive' },
    texture: { label: 'texture', kind: 'texture' as const },
  }
  static override transient = [
    'current',
    'flipX',
    'player',
    'sheets',
    'texs',
    'failedSheets',
    'mesh',
    'frame',
    'frameScaleX',
    'frameScaleY',
  ]

  /** Spritesheet URL. */
  texture = ''
  /** Sheet grid dimensions. */
  cols = 1
  rows = 1
  // Slicing params for sheets whose frames don't fill the image (margins,
  // gaps, fixed cell size). In image pixels; 0 = default uniform grid.
  gridOffsetX = 0
  gridOffsetY = 0
  spacingX = 0
  spacingY = 0
  cellWidth = 0
  cellHeight = 0
  /** Explicit frame rects for the main sheet (packed sheets); wins over the grid. */
  cells: SheetCell[] = []
  /** Additional sheets after the main one; clip frames continue across them. */
  extraSheets: SheetDef[] = []
  // Size in world units. Reactive like Sprite's: assigning rescales the unit
  // quad, even outside the simulation loop (the editor drags them live).
  private _width = 1
  private _height = 1
  get width(): number {
    return this._width
  }
  set width(value: number) {
    this._width = value
    this.syncQuad()
  }
  get height(): number {
    return this._height
  }
  set height(value: number) {
    this._height = value
    this.syncQuad()
  }
  private _offsetX = 0
  private _offsetY = 0
  get offsetX(): number {
    return this._offsetX
  }
  set offsetX(value: number) {
    this._offsetX = value
    this.syncQuad()
  }
  get offsetY(): number {
    return this._offsetY
  }
  set offsetY(value: number) {
    this._offsetY = value
    this.syncQuad()
  }

  private _anchorX = 0.5
  private _anchorY = 0.5
  get anchorX(): number {
    return this._anchorX
  }
  set anchorX(value: number) {
    this._anchorX = clampAnchor(value)
    this.syncQuad()
  }
  get anchorY(): number {
    return this._anchorY
  }
  set anchorY(value: number) {
    this._anchorY = clampAnchor(value)
    this.syncQuad()
  }

  pixelArt = true

  // Draw order among sprites: higher layers render in front. Same-layer
  // sprites fall back to spawn order, so give overlap an explicit layer.
  private _layer = 0
  get layer(): number {
    return this._layer
  }
  set layer(value: number) {
    this._layer = value
    if (this.mesh) this.mesh.position.z = value * 0.01
  }

  /** Y-sort pass hook: overrides the layer-derived z for this frame. */
  setSortZ(z: number): void {
    if (this.mesh) this.mesh.position.z = z
  }

  /** Mirrored state, readable by Runtime Snapshots; write via setFlipX. */
  flipX = false
  /** Mirrors the quad horizontally — directional clips reuse east art for west. */
  setFlipX(value: boolean): void {
    if (this.flipX === value) return
    this.flipX = value
    this.syncQuad()
  }

  // Emissive (issue #78 CA-10): never darkened by the light-map, drawn after
  // it at full brightness. On its own render layer.
  private _emissive = false
  get emissive(): boolean {
    return this._emissive
  }
  set emissive(value: boolean) {
    this._emissive = value === true
    if (this.mesh) setEmissive(this.mesh, this._emissive)
  }

  clips: Record<string, ClipDef> = {}
  initialClip?: string

  /** Clip currently playing. */
  current?: string

  /** The names a StateMachine can ask for (the Clip Target seam, issue #166). */
  get clipNames(): readonly string[] {
    return Object.keys(this.clips)
  }

  /** True once a non-looping clip has held its last frame for its whole duration; false after `play`. */
  get clipFinished(): boolean {
    return this.player.finished
  }

  private readonly player = new ClipPlayer()
  private sheets: SheetDef[] = []
  // One clone per sheet, never drawn nor uploaded: its repeat and offset are
  // the cell this sprite shows of that sheet.
  private texs: THREE.Texture[] = []
  // Clones whose sheet failed to load: their frames draw flat (CA-4).
  private readonly failedSheets = new Set<THREE.Texture>()
  /** The shared texture of each sheet, held so that it stays uploaded while this sprite lives; its own mesh, with batching off, draws them. */
  private _holds: SpriteTextureHold[] = []
  // The drawn quad, or under Sprite Batches (ADR 0024) the hidden anchor of
  // this sprite's instance, whose frame UV is read from the sheet clone.
  private mesh?: SpriteMesh
  private frame = 0
  // Current frame's quad scale relative to the sheet's largest cell: always
  // 1 on grid sheets, per-frame on cell sheets (frames vary in pixel size).
  private frameScaleX = 1
  private frameScaleY = 1

  override onReady(): void {
    const main: SheetDef = {
      texture: this.texture,
      cols: this.cols,
      rows: this.rows,
      gridOffsetX: this.gridOffsetX,
      gridOffsetY: this.gridOffsetY,
      spacingX: this.spacingX,
      spacingY: this.spacingY,
      cellWidth: this.cellWidth,
      cellHeight: this.cellHeight,
    }
    if (this.cells.length) main.cells = this.cells
    this.sheets = [main, ...this.extraSheets]
    const texOf = (sheet: SheetDef): THREE.Texture => {
      const tex = this.sheetTexture(sheet.texture)
      tex.repeat.set(1 / Math.max(1, sheet.cols), 1 / Math.max(1, sheet.rows))
      return tex
    }
    const mainTex = texOf(main)
    this.texs = [mainTex, ...this.extraSheets.map(texOf)]
    const batches = spriteBatchesOf(this.game)
    this._holds = batches ? this.sheets.map((_, index) => batches.hold(this.sheetKey(index))) : []
    if (batches?.enabled) {
      const instance = batches.attach(this.sheetKey(0))
      instance.shownSheet = 0
      instance.uvSource = this.texs[0] ?? instance.uvSource
      this.mesh = instance.anchor
    } else {
      this.mesh = this.buildMesh(mainTex)
    }
    this.mesh.position.z = this.layer * 0.01
    setEmissive(this.mesh, this._emissive)
    this.syncQuad()
    this.entity.node.add(this.mesh)
    if (this.initialClip) this.play(this.initialClip)
  }

  /** The sprite's own quad over the shared texture of each of its sheets, showing the cell `mainTex` cuts of the first. */
  private buildMesh(mainTex: THREE.Texture): SpriteMesh {
    const map = this._holds[0]?.texture ?? null
    const material = new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: TRANSPARENT_TEXEL_ALPHA })
    return new THREE.Mesh(quadGeometry(mainTex), material)
  }

  /**
   * Switches clip. Repeating the running clip's name doesn't restart it; once
   * a non-looping clip has finished it does (issue #166 CA-3), so a state
   * re-entered after its one-shot clip ended replays it instead of reporting
   * `clip:end` on every step.
   */
  play(name: string): void {
    if (this.current === name && !this.player.finished) return
    const clip = this.clips[name]
    if (!clip) return
    this.player.set(clip)
    this.current = name
  }

  override onUpdate(dt: number): void {
    if (this.texs.length === 0 || !this.current) return
    this.showFrame(this.player.advance(dt))
  }

  override onDestroy(): void {
    const instance = spriteInstanceOf(this.mesh)
    if (instance) {
      instance.release()
    } else {
      this.mesh?.removeFromParent()
      this.mesh?.geometry.dispose()
      if (this.mesh) spriteBatchesOf(this.game)?.retire(this.mesh.material)
    }
    this.mesh = undefined
    // Only this sprite's clones: the cached bases are game.assets' own.
    for (const tex of this.texs) tex.dispose()
    this.texs = []
    this.failedSheets.clear()
    for (const hold of this._holds) hold.release()
    this._holds = []
  }

  /**
   * This sprite's clone of the sheet's cached base, which carries the cell
   * it shows and is never drawn itself. Non-uniform slicing needs the
   * image's pixel size, so the current frame is re-applied once the sheet
   * settles — on a cache hit too, whose settlement is already resolved —
   * unless this sprite was destroyed meanwhile. A sheet that fails is
   * remembered so the quad shows its flat material on that sheet's frames
   * instead of sampling an image that never arrived (CA-4). An empty url
   * (a sheet not authored yet) owns a bare texture and never touches
   * game.assets, so it counts nowhere and warns about nothing.
   */
  private sheetTexture(url: string): THREE.Texture {
    if (!url) return new THREE.Texture()
    const { texture, settled } = this.game.assets.texture(url)
    reportRejection(settled.then((outcome) => {
      if (!this.texs.includes(texture)) return
      if (outcome === 'failed') this.failedSheets.add(texture)
      this.applyFrame()
    }), 'sheet texture settle')
    return texture
  }

  /** The batch key of a sheet: its art, this sprite's filtering, a rectangle. */
  private sheetKey(index: number): SpriteBatchKey {
    return { texture: this.sheets[index]?.texture ?? '', pixelArt: this.pixelArt, shape: 'rectangle' }
  }

  private showFrame(index: number): void {
    this.frame = index
    this.applyFrame()
  }

  /** Repositions/rescales the displayed frame inside its anchored full-size box. */
  private syncQuad(): void {
    if (!this.mesh) return
    const placement = spritePlacement({
      width: this.width,
      height: this.height,
      offsetX: this.offsetX,
      offsetY: this.offsetY,
      anchorX: this.anchorX,
      anchorY: this.anchorY,
      flipX: this.flipX,
      frameScaleX: this.frameScaleX,
      frameScaleY: this.frameScaleY,
    })
    this.mesh.position.x = placement.x
    this.mesh.position.y = placement.y
    this.mesh.scale.set(placement.scaleX, placement.scaleY, 1)
  }

  private applyFrame(): void {
    const located = locateFrame(this.sheets, this.frame)
    const sheet = this.sheets[located.sheet]
    const tex = this.texs[located.sheet]
    if (!sheet || !tex) return
    this.cutFrame(sheet, located.frame, tex)
    const instance = spriteInstanceOf(this.mesh)
    if (instance) this.showOnInstance(instance, located.sheet, tex)
    else if (this.mesh) this.showOnMesh(this.mesh, located.sheet, tex)
  }

  /** The cell `tex` cuts, through the batch of its sheet; the untextured one once that sheet failed. */
  private showOnInstance(instance: SpriteInstance, index: number, tex: THREE.Texture): void {
    const failed = this.failedSheets.has(tex)
    if (instance.shownSheet !== index || instance.shownSheetFailed !== failed) {
      instance.moveTo(failed ? UNTEXTURED : this.sheetKey(index))
      instance.shownSheet = index
      instance.shownSheetFailed = failed
    }
    instance.uvSource = tex
  }

  /** The cell `tex` cuts, through the quad's own UVs over the sheet's shared texture; none once that sheet failed. */
  private showOnMesh({ geometry, material }: SpriteMesh, index: number, tex: THREE.Texture): void {
    const map = this.failedSheets.has(tex) ? null : (this._holds[index]?.texture ?? null)
    if (material.map !== map) {
      material.map = map
      material.needsUpdate = true
    }
    writeQuadUvs(geometry, tex)
  }

  /** Sets `tex`'s repeat and offset to the sheet's `frame`, and the quad's scale to that cell's size. */
  private cutFrame(sheet: SheetDef, frame: number, tex: THREE.Texture): void {
    const scale = frameScale(sheet, frame)
    if (this.frameScaleX !== scale.x || this.frameScaleY !== scale.y) {
      this.frameScaleX = scale.x
      this.frameScaleY = scale.y
      this.syncQuad()
    }
    const image = tex.image as { width?: number; height?: number } | undefined
    if (image?.width && image?.height) {
      const cell = sheetCell(image.width, image.height, sheet.cols, sheet.rows, frame, sheet)
      tex.repeat.set(cell.width / image.width, cell.height / image.height)
      tex.offset.set(cell.x / image.width, 1 - (cell.y + cell.height) / image.height)
      return
    }
    // Image not loaded yet: explicit cells wait for its pixel size, which
    // uniform-grid math does not need.
    if (sheet.cells?.length) return
    const cols = Math.max(1, sheet.cols)
    const rows = Math.max(1, sheet.rows)
    tex.offset.set((frame % cols) / cols, 1 - (Math.floor(frame / cols) + 1) / rows)
  }
}
