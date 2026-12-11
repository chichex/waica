import * as THREE from 'three/webgpu'
import { gameViewport, type ViewportRect } from './anchored-pieces.js'
import type { PointerResolution } from './pointer.js'

/** What a PixelFrame reads from its Game's renderer, live: three's own methods. */
export interface PixelFrameRenderer {
  /** Drawing-buffer pixels per CSS pixel. */
  getPixelRatio(): number
  getDrawingBufferSize(target: THREE.Vector2): THREE.Vector2
}

/** A frame's size in Frame Pixels (ADR 0040). */
export interface FramePixels {
  width: number
  height: number
}

/**
 * Where a view's center is drawn from so that its edge lands on a whole
 * frame pixel (ADR 0040): the view's low edge (`center - half`) rounded to a
 * multiple of `pixel`, then `half` added back. With an even number of pixels
 * across the view this is the center rounded to a whole pixel; with an odd
 * one it keeps the pixel grid on the edges rather than through the middle.
 */
export function snapViewCenter(center: number, half: number, pixel: number): number {
  return Math.round((center - half) / pixel) * pixel + half
}

/**
 * The largest rect, centered on a `canvas` of this CSS size, that shows
 * `resolution` at a whole number of drawing-buffer pixels per frame
 * pixel; null when not even one fits (the canvas is smaller than the
 * resolution). Each value carries a thousandth of a drawing-buffer pixel
 * more, so three's floor of `rect × pixelRatio` lands exactly on the whole
 * multiple whatever the ratio's float rounding.
 */
export function wholeScaleViewport(
  canvas: { width: number; height: number },
  pixelRatio: number,
  resolution: PointerResolution,
): ViewportRect | null {
  const frameWidth = Math.round(resolution.width)
  const frameHeight = Math.round(resolution.height)
  const bufferWidth = Math.floor(canvas.width * pixelRatio)
  const bufferHeight = Math.floor(canvas.height * pixelRatio)
  const scale = Math.floor(Math.min(bufferWidth / frameWidth, bufferHeight / frameHeight))
  if (!(scale >= 1)) return null
  const device = (pixels: number): number => (pixels + 1e-3) / pixelRatio
  return {
    x: device(Math.floor((bufferWidth - frameWidth * scale) / 2)),
    y: device(Math.floor((bufferHeight - frameHeight * scale) / 2)),
    width: device(frameWidth * scale),
    height: device(frameHeight * scale),
  }
}

/**
 * The frame the live scene is drawn into (ADR 0040): where it sits on the
 * canvas and, while the scene is pixel-perfect (`render.pixelPerfect`), its
 * pixel grid. A frame pixel is one pixel of the fixed resolution, or one
 * drawing-buffer pixel without one. A pixel-perfect scene under a fixed
 * resolution draws its frame at that resolution and shows it at the largest
 * whole scale that fits; every other scene keeps the letterbox (or the whole
 * canvas) it always had.
 */
export class PixelFrame {
  private on = false
  private readonly buffer = new THREE.Vector2()

  constructor(
    private readonly renderer: PixelFrameRenderer,
    private readonly resolution: PointerResolution | null,
  ) {}

  /** True while the live scene is pixel-perfect (a 2D scene's `render.pixelPerfect`). */
  get active(): boolean {
    return this.on
  }

  /** True while the frame is drawn at the fixed resolution and scaled up by a whole number: a pixel-perfect scene with one. */
  get lowResolution(): boolean {
    return this.on && this.resolution !== null
  }

  /** Adopts the live scene's switch; true when it flipped, so the Game fits its viewport again. */
  adopt(pixelPerfect: boolean): boolean {
    const changed = this.on !== pixelPerfect
    this.on = pixelPerfect
    return changed
  }

  /**
   * The rect the game is drawn into, in CSS px from the canvas's top-left
   * corner: the whole-scale rect of a low-resolution frame when one fits,
   * else the game viewport (the letterbox, or the whole canvas).
   */
  viewport(width: number, height: number): ViewportRect {
    const whole =
      this.lowResolution && this.resolution
        ? wholeScaleViewport({ width, height }, this.renderer.getPixelRatio(), this.resolution)
        : null
    return whole ?? gameViewport(width, height, this.resolution)
  }

  /**
   * How many Frame Pixels the frame has across and down while the scene is
   * pixel-perfect: the fixed resolution's, or the drawing buffer's; null
   * otherwise. The view divided by them is one Frame Pixel on each axis,
   * which differ when a fractional device pixel ratio floors the buffer.
   */
  pixels(): FramePixels | null {
    if (!this.on) return null
    const { width, height } = this.resolution ?? this.renderer.getDrawingBufferSize(this.buffer)
    const size = { width: Math.round(width), height: Math.round(height) }
    return size.width > 0 && size.height > 0 ? size : null
  }
}
