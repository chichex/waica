import BloomNode from 'three/addons/tsl/display/BloomNode.js'
import { colorSpaceToWorking, max, min, smoothstep, texture, uniform, uv, vec4 } from 'three/tsl'
import * as THREE from 'three/webgpu'
import type { BloomEffect } from './scene-render-options.js'

/** How far over the threshold light counts in full, so a pixel that crosses it fades in: three's own width. */
const THRESHOLD_FADE = 0.01

/**
 * The most linear light a pixel gives its halo. three's targets are half-float, 65504 at most, and the halo may add
 * up to 12 times a blurred pixel: a mirror-like highlight brighter than this would overflow them, and the overflow
 * spreads as a black hole.
 */
const BRIGHTEST = 5000

/** The widest of the five blurs three adds up: it spans a whole 640×360 frame, a veil over it and no halo. */
const WIDEST_BLUR = 4

/** The least side three can halve five times, from half of it, and keep a pixel. */
const LEAST_SIDE = 32

/**
 * The light of `frame` that spreads a halo, linear. The whole frame counts, whatever drew it. A pixel is compared by
 * its brightest channel and not by its luminance, as three does: a blue or an orange above white glows too.
 */
function lightOver(threshold: THREE.UniformNode<'float'>, frame: THREE.Texture): THREE.Node<'vec4'> {
  const light = colorSpaceToWorking(texture(frame, uv()), THREE.SRGBColorSpace).rgb
  const over = smoothstep(threshold, threshold.add(THRESHOLD_FADE), max(light.r, light.g, light.b))
  return vec4(min(light, BRIGHTEST).mul(over), 1)
}

/**
 * The halo of a frame in high dynamic range (issue #442), in linear light:
 * three's BloomNode over the target the frame was drawn into, which holds
 * sRGB values past 1. What it changes in three's node:
 *
 * - its size follows the frame and not the canvas, whose letterbox bars
 *   would stretch the halo;
 * - it is drawn on every draw of the engine. three draws it once per browser
 *   frame, and not at all before the first of them;
 * - its widest blur is left out.
 */
export class FrameBloom extends BloomNode {
  /** What the scene's threshold sets. three's own `threshold`, on luminance, stays at 0. */
  readonly lightThreshold: THREE.UniformNode<'float'>

  constructor(private readonly frame: THREE.RenderTarget) {
    const lightThreshold = uniform(1)
    super(lightOver(lightThreshold, frame.texture))
    this.lightThreshold = lightThreshold
    this.updateBeforeType = THREE.NodeUpdateType.RENDER
    this.bloomTintColors[WIDEST_BLUR]?.setScalar(0)
  }

  /** Takes the scene's bloom, for the next draw on. */
  adopt({ intensity, radius, threshold }: BloomEffect): void {
    this.strength.value = intensity
    this.radius.value = radius
    this.lightThreshold.value = threshold
  }

  /** three calls it before each draw with the canvas's size, which is not the frame's under a fixed resolution. */
  override setSize(): void {
    super.setSize(Math.max(this.frame.width, LEAST_SIDE), Math.max(this.frame.height, LEAST_SIDE))
  }
}
