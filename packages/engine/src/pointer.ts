import { gameViewport } from './anchored-pieces.js'
import { isPerspectiveCamera, type ViewCamera } from './camera-projection.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import type { Input } from './input.js'
import { raycastPick, type ViewportFraction } from './pointer-raycast.js'
import { projectIsometric, unprojectIsometric, type ProjectedPoint } from './projection.js'
import { ySortZ } from './render-sort.js'
import { AnimatedSprite } from './components/animated-sprite.js'
import { Sprite } from './components/sprite.js'
import { spritePlacement } from './sprite-placement.js'

/** Fixed-resolution letterbox target; a duck-typed subset of GameResolution. */
export interface PointerResolution {
  width: number
  height: number
}

/** The orthographic camera state a Pointer needs; a duck-typed THREE.OrthographicCamera. */
export interface PointerCamera {
  position: { x: number; y: number }
  left: number
  right: number
  top: number
  bottom: number
}

export interface PointerDeps {
  /** The live camera, or a function returning it when the scene can swap cameras. */
  camera: ViewCamera | (() => ViewCamera)
  /** Fixed resolution (letterbox target), or null to fill the canvas; `viewport`, when given, wins. */
  resolution?: PointerResolution | null
  /** The rect the game is drawn into on a canvas of this CSS size, read at every click: the Game's own (ADR 0040). */
  viewport?: (width: number, height: number) => { x: number; y: number; width: number; height: number }
  /** The scene's active render projection, read live. */
  projection: () => 'isometric' | null
  /** Live entity list — read at pick time, so later spawns are visible. */
  entities: readonly Entity[]
  /** @internal The free area of a playing orbit, including a custom touch pad's background. */
  touchLook?: { enabled: () => boolean; padArea: (path: readonly EventTarget[]) => boolean }
}

/**
 * One resolved click: the logical-space point, plus the entity picked there
 * (if any). In a 3D scene the point is in world space and carries `z`.
 */
export interface PointerPick {
  readonly point: ProjectedPoint & { readonly z?: number }
  readonly entity: Entity | null
}

interface LookContact {
  id: number
  x: number
  y: number
  tapCanvas: boolean
  dragged: boolean
}

/** A small bit of finger jitter still counts as a tap, in CSS pixels. */
const TAP_SLOP = 4

interface LetterboxRect {
  vx: number
  vy: number
  vw: number
  vh: number
}

interface PointerHit {
  entity: Entity
  layer: number
  y: number
}

interface PointerSpriteBox {
  width: number
  height: number
  offsetX: number
  offsetY: number
  anchorX: number
  anchorY: number
  layer: number
}

function spriteBoxOf(component: unknown): PointerSpriteBox | null {
  if (!(component instanceof Sprite) && !(component instanceof AnimatedSprite)) return null
  return {
    width: component.width,
    height: component.height,
    offsetX: component.offsetX,
    offsetY: component.offsetY,
    anchorX: component.anchorX,
    anchorY: component.anchorY,
    layer: component.layer,
  }
}

/**
 * Engine-owned pointer primitive (ADR-0010): the only place a click/tap on
 * the game canvas is read. Converts a real `pointerdown` into a logical-space
 * point (camera, letterbox, isometric unprojection) plus the entity picked
 * there — resolved against declared sprite bounds (width/height/offset/anchor
 * at the entity's projected position), y-sort breaking ties front-most wins —
 * and queues it as one pending click for a consumer (ClickToMove) to drain.
 * The Runtime Bridge injects a click through the same resolution, in logical
 * coordinates, via injectClick.
 */
export class Pointer {
  private pending: PointerPick | null = null
  private readonly liveCamera: () => ViewCamera
  private contact: LookContact | null = null
  private lookX = 0
  private lookY = 0

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly deps: PointerDeps,
  ) {
    const { camera } = this.deps
    this.liveCamera = typeof camera === 'function' ? camera : () => camera
    this.canvas.addEventListener('pointerdown', this.handlePointerDown)
    if (deps.touchLook) {
      window.addEventListener('touchstart', this.onTouchStart, { capture: true, passive: true })
      window.addEventListener('touchend', this.onTouchEnd, true)
      window.addEventListener('touchcancel', this.onTouchCancel, true)
    }
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown)
    window.removeEventListener('touchstart', this.onTouchStart, true)
    window.removeEventListener('touchmove', this.onTouchMove, true)
    window.removeEventListener('touchend', this.onTouchEnd, true)
    window.removeEventListener('touchcancel', this.onTouchCancel, true)
    this.cancelTouchLook()
    this.pending = null
  }

  /** @internal A canceled gesture never picks or passes movement to the camera. */
  cancelTouchLook(): void {
    this.dropContact()
    this.lookX = this.lookY = 0
  }

  /** @internal A finger that is down gives no click as it lifts, and goes on looking. */
  cancelTap(): void {
    if (this.contact) this.contact.tapCanvas = false
  }

  /** @internal Runs after device activity is polled, before mouse movement is frozen for the step. */
  applyTouchLook(input: Input): void {
    if (!this.deps.touchLook?.enabled()) this.cancelTouchLook()
    if (this.lookX !== 0 || this.lookY !== 0) input.injectLook(this.lookX, this.lookY)
    this.lookX = this.lookY = 0
  }

  /**
   * Consumes and clears the pending click, if any. A consumer (the grid
   * player role's update) drains this once per simulated frame, so a click
   * queued while paused takes effect on the next stepped frame.
   */
  takePending(): PointerPick | null {
    const pick = this.pending
    this.pending = null
    return pick
  }

  /**
   * Programmatic click injection (Runtime Bridge CA-10) — resolved through
   * the exact same picking a real click uses. In a 2D scene `x` and `y` are
   * logical coordinates and the pick always exists. In a 3D scene they are
   * canvas CSS pixels from its top-left corner, as a pointer event reports
   * them, and a ray that meets neither a model nor the ground gives null.
   */
  injectClick(x: number, y: number): PointerPick | null {
    const camera = this.liveCamera()
    if (isPerspectiveCamera(camera)) return this.queue(this.pickAt(this.viewportFraction(x, y)))
    const renderPoint = this.toRenderPoint(x, y)
    return this.queue(this.resolveRenderPoint(renderPoint.x, renderPoint.y))
  }

  /** Makes a pick the pending click; no pick leaves any earlier click alone. */
  private queue(pick: PointerPick | null): PointerPick | null {
    if (pick) this.pending = pick
    return pick
  }

  private handlePointerDown = (event: PointerEvent): void => {
    // Orbit look defers a touch pick until the contact is confirmed to be a tap.
    if (event.button !== 0 || (event.pointerType === 'touch' && this.deps.touchLook?.enabled())) return
    this.pickClientPoint(event.clientX, event.clientY)
  }

  private pickClientPoint(x: number, y: number): void {
    const rect = this.canvas.getBoundingClientRect()
    this.queue(this.pickAt(this.viewportFraction(x - rect.left, y - rect.top)))
  }

  private onTouchStart = (event: TouchEvent): void => {
    const look = this.deps.touchLook
    if (this.contact || !look?.enabled()) return
    const path = event.composedPath()
    const tapCanvas = path.includes(this.canvas)
    if (!tapCanvas && !look.padArea(path)) return
    const touch = event.changedTouches[0]
    if (!touch) return
    this.contact = { id: touch.identifier, x: touch.clientX, y: touch.clientY, tapCanvas, dragged: false }
    // Not passive, to stop the page from scrolling under a look drag: listened to only while a finger looks,
    // so a page with a game that has no orbit look scrolls without waiting for this.
    window.addEventListener('touchmove', this.onTouchMove, { capture: true, passive: false })
  }

  private onTouchMove = (event: TouchEvent): void => {
    const contact = this.contact
    if (!contact) return
    const touch = changedContact(event, contact.id)
    if (!touch) return
    // Stop page scrolling on the first move, even while it is inside the tap slop.
    if (event.cancelable) event.preventDefault()
    const dx = touch.clientX - contact.x
    const dy = touch.clientY - contact.y
    if (!contact.dragged && Math.hypot(dx, dy) < TAP_SLOP) return
    contact.dragged = true
    contact.x = touch.clientX
    contact.y = touch.clientY
    this.lookX += dx
    this.lookY += dy
  }

  private onTouchEnd = (event: TouchEvent): void => {
    const contact = this.contact
    if (!contact || !changedContact(event, contact.id)) return
    this.dropContact()
    if (!contact.dragged && contact.tapCanvas) this.pickClientPoint(contact.x, contact.y)
  }

  private dropContact(): void {
    this.contact = null
    window.removeEventListener('touchmove', this.onTouchMove, true)
  }

  private onTouchCancel = (event: TouchEvent): void => {
    if (this.contact && changedContact(event, this.contact.id)) this.cancelTouchLook()
  }

  /** The pick under a viewport position: the 2D sprite boxes, or a 3D scene's raycast. */
  private pickAt(at: ViewportFraction | null): PointerPick | null {
    const camera = this.liveCamera()
    if (!at) return null
    if (isPerspectiveCamera(camera)) return raycastPick<Entity>(camera, at, this.deps.entities)
    const renderX = camera.position.x + camera.left + at.nx * (camera.right - camera.left)
    const renderY = camera.position.y + camera.top - at.ny * (camera.top - camera.bottom)
    return this.resolveRenderPoint(renderX, renderY)
  }

  /**
   * Where a canvas point (CSS px from its top-left corner) falls inside the
   * letterboxed viewport, as fractions of its width and height; null on a
   * letterbox bar (not a click on the world) or before the canvas has a size.
   */
  private viewportFraction(px: number, py: number): ViewportFraction | null {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    if (w <= 0 || h <= 0) return null
    const { vx, vy, vw, vh } = this.letterboxRect(w, h)
    if (vw <= 0 || vh <= 0) return null
    const nx = (px - vx) / vw
    const ny = (py - vy) / vh
    return nx < 0 || nx > 1 || ny < 0 || ny > 1 ? null : { nx, ny }
  }

  private letterboxRect(w: number, h: number): LetterboxRect {
    const drawn = this.deps.viewport?.(w, h) ?? gameViewport(w, h, this.deps.resolution ?? null)
    return { vx: drawn.x, vy: drawn.y, vw: drawn.width, vh: drawn.height }
  }

  private toRenderPoint(logicalX: number, logicalY: number): ProjectedPoint {
    return this.deps.projection() === 'isometric'
      ? projectIsometric(logicalX, logicalY)
      : { x: logicalX, y: logicalY }
  }

  private resolveRenderPoint(renderX: number, renderY: number): PointerPick {
    const point =
      this.deps.projection() === 'isometric'
        ? unprojectIsometric(renderX, renderY)
        : { x: renderX, y: renderY }
    return { point, entity: this.pickEntity(renderX, renderY) }
  }

  /**
   * The entity whose projected sprite bounds contain the render-space point,
   * front-most under y-sort winning ties (ADR-0010, CA-1). Ignores current
   * animation frame and mirroring: picking is scoped to the declared
   * width/height/offset/anchor box, not the momentary displayed frame.
   */
  private pickEntity(renderX: number, renderY: number): Entity | null {
    const hits: PointerHit[] = []
    for (const entity of this.deps.entities) {
      if (!entity.alive) continue
      for (const component of entity.components) {
        const box = spriteBoxOf(component)
        if (!box) continue
        const anchor =
          this.deps.projection() === 'isometric'
            ? projectIsometric(entity.position.x, entity.position.y)
            : { x: entity.position.x, y: entity.position.y }
        const placement = spritePlacement({
          width: box.width,
          height: box.height,
          offsetX: box.offsetX,
          offsetY: box.offsetY,
          anchorX: box.anchorX,
          anchorY: box.anchorY,
          flipX: false,
          frameScaleX: 1,
          frameScaleY: 1,
        })
        const halfW = Math.abs(placement.scaleX) / 2
        const halfH = Math.abs(placement.scaleY) / 2
        const centerX = anchor.x + placement.x
        const centerY = anchor.y + placement.y
        if (
          renderX >= centerX - halfW &&
          renderX <= centerX + halfW &&
          renderY >= centerY - halfH &&
          renderY <= centerY + halfH
        ) {
          // Matches applyYSort (render-sort.ts)'s key exactly: the entity's node
          // position, which for an isometric scene is the projected Y (the
          // same `anchor.y` just used to place this box), not the logical one.
          hits.push({ entity, layer: box.layer, y: anchor.y })
          break
        }
      }
    }
    return frontMostHit(hits)
  }
}

/** Connects the Pointer to the game's live view and the touch pad's free area. */
export function createGamePointer(canvas: HTMLCanvasElement, game: Game, orbitPlaying: () => boolean): Pointer {
  const controls = game.ui.touchControls
  return new Pointer(canvas, {
    camera: () => game.camera,
    viewport: (width, height) => game.pixelFrame.viewport(width, height),
    projection: () => game.projection,
    entities: game.entities,
    touchLook: {
      enabled: () => orbitPlaying() && controls.lookEnabled,
      padArea: (path) => controls.isFreeArea(path),
    },
  })
}

/** Find the native touch ID; it is independent of the stick and buttons' pointer IDs. */
function changedContact(event: TouchEvent, id: number): Touch | undefined {
  return Array.from(event.changedTouches).find((touch) => touch.identifier === id)
}

/** The front-most hit under y-sort; on an exact z tie the earlier hit wins. */
function frontMostHit(hits: readonly PointerHit[]): Entity | null {
  const [first] = hits
  if (!first) return null
  if (hits.length === 1) return first.entity
  const z = ySortZ(hits.map((h) => ({ layer: h.layer, y: h.y })))
  let best = first
  let bestZ = zOfHit(z, 0)
  for (const [index, hit] of hits.entries()) {
    const hitZ = zOfHit(z, index)
    if (hitZ > bestZ) {
      best = hit
      bestZ = hitZ
    }
  }
  return best.entity
}

/** `ySortZ` returns one z per entry, so every hit index has one. */
function zOfHit(z: readonly number[], index: number): number {
  const value = z[index]
  if (value === undefined) throw new Error(`ySortZ returned no z for pointer hit ${index}`)
  return value
}
