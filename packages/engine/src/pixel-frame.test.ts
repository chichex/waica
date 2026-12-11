import type { Vector2 } from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { gameViewport } from './anchored-pieces.js'
import { PixelFrame, snapViewCenter, wholeScaleViewport, type PixelFrameRenderer } from './pixel-frame.js'

/** A renderer reporting a CSS canvas size times its pixel ratio, as three does. */
function rendererOf(width: number, height: number, pixelRatio = 1): PixelFrameRenderer {
  return {
    getPixelRatio: () => pixelRatio,
    getDrawingBufferSize: (target: Vector2) => target.set(Math.floor(width * pixelRatio), Math.floor(height * pixelRatio)),
  }
}

/** What three makes of a CSS rect: each component times the pixel ratio, floored. */
function devicePixels(rect: { x: number; y: number; width: number; height: number }, pixelRatio: number): number[] {
  return [rect.x, rect.y, rect.width, rect.height].map((value) => Math.floor(value * pixelRatio))
}

describe('snapViewCenter (ADR 0040)', () => {
  it('rounds the center to a whole pixel when the view spans an even number of pixels', () => {
    const pixel = 10 / 360
    const snapped = snapViewCenter(3.1416, 5, pixel)
    expect(snapped / pixel).toBeCloseTo(Math.round(3.1416 / pixel), 9)
    expect(Math.abs(snapped - 3.1416)).toBeLessThanOrEqual(pixel / 2)
  })

  it('puts the view edge on a whole pixel when the view spans an odd number of pixels', () => {
    const pixel = 0.1
    const half = 0.25
    const snapped = snapViewCenter(0.33, half, pixel)
    expect((snapped - half) / pixel).toBeCloseTo(1, 9)
  })

  it('is a function of its inputs alone: the same center always lands on the same pixel', () => {
    const pixel = 12 / 1080
    const centers = [0.0001, 1.23456, -7.654321, 42.5]
    const first = centers.map((center) => snapViewCenter(center, 6, pixel))
    const again = centers.map((center) => snapViewCenter(center, 6, pixel))
    expect(again).toEqual(first)
  })
})

describe('wholeScaleViewport (ADR 0040)', () => {
  it('fits the resolution exactly when the canvas is a whole multiple of it', () => {
    expect(devicePixels(wholeScaleViewport({ width: 1920, height: 1080 }, 1, { width: 640, height: 360 }) ?? { x: 0, y: 0, width: 0, height: 0 }, 1)).toEqual([0, 0, 1920, 1080])
  })

  it('scales by the largest whole number that fits and centers the rest as letterbox', () => {
    const rect = wholeScaleViewport({ width: 1366, height: 768 }, 1, { width: 640, height: 360 })
    expect(rect && devicePixels(rect, 1)).toEqual([43, 24, 1280, 720])
  })

  it('counts drawing-buffer pixels, so a high-density screen gets the larger scale', () => {
    const rect = wholeScaleViewport({ width: 960, height: 540 }, 2, { width: 640, height: 360 })
    expect(rect && devicePixels(rect, 2)).toEqual([0, 0, 1920, 1080])
  })

  it('lands on whole device pixels under a fractional pixel ratio', () => {
    const rect = wholeScaleViewport({ width: 1093, height: 615 }, 1.25, { width: 320, height: 180 })
    // 1366 × 768 drawing-buffer pixels: scale 4 → 1280 × 720, margins 43 and 24.
    expect(rect && devicePixels(rect, 1.25)).toEqual([43, 24, 1280, 720])
  })

  it('is null when not even one frame pixel per drawing-buffer pixel fits', () => {
    expect(wholeScaleViewport({ width: 600, height: 300 }, 1, { width: 640, height: 360 })).toBeNull()
  })
})

describe('PixelFrame (ADR 0040)', () => {
  it('is off until a scene turns it on, and reports when the switch flips', () => {
    const frame = new PixelFrame(rendererOf(640, 360), null)
    expect(frame.active).toBe(false)
    expect(frame.pixels()).toBeNull()
    expect(frame.adopt(true)).toBe(true)
    expect(frame.adopt(true)).toBe(false)
    expect(frame.active).toBe(true)
    expect(frame.adopt(false)).toBe(true)
  })

  it('takes one pixel of the fixed resolution as the frame pixel', () => {
    const frame = new PixelFrame(rendererOf(1920, 1080), { width: 320, height: 180 })
    frame.adopt(true)
    expect(frame.pixels()).toEqual({ width: 320, height: 180 })
    expect(frame.lowResolution).toBe(true)
  })

  it('takes one drawing-buffer pixel as the frame pixel without a fixed resolution', () => {
    const frame = new PixelFrame(rendererOf(800, 450, 2), null)
    frame.adopt(true)
    expect(frame.pixels()).toEqual({ width: 1600, height: 900 })
    // A fractional ratio floors each axis on its own: 1093×615 CSS px at 1.25 is 1366×768, not 1366.25×768.75.
    const fractional = new PixelFrame(rendererOf(1093, 615, 1.25), null)
    fractional.adopt(true)
    expect(fractional.pixels()).toEqual({ width: 1366, height: 768 })
    expect(frame.lowResolution).toBe(false)
  })

  it('keeps the letterbox while off, and the whole canvas without a fixed resolution', () => {
    const fixed = new PixelFrame(rendererOf(1366, 768), { width: 640, height: 360 })
    expect(fixed.viewport(1366, 768)).toEqual(gameViewport(1366, 768, { width: 640, height: 360 }))
    const fill = new PixelFrame(rendererOf(1366, 768), null)
    fill.adopt(true)
    expect(fill.viewport(1366, 768)).toEqual({ x: 0, y: 0, width: 1366, height: 768 })
  })

  it('shows a pixel-perfect frame at a whole scale, and falls back to the letterbox when none fits', () => {
    const frame = new PixelFrame(rendererOf(1366, 768), { width: 640, height: 360 })
    frame.adopt(true)
    expect(devicePixels(frame.viewport(1366, 768), 1)).toEqual([43, 24, 1280, 720])
    expect(frame.viewport(600, 300)).toEqual(gameViewport(600, 300, { width: 640, height: 360 }))
  })
})
