import { abs, ceil, clamp, float, Fn, fract, int, Loop, max, min, textureLevel, uniform, uv, vec2, vec4 } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { FrameQuad } from './frame-quad.js'

/** The smallest near/far ratio the filter reconstructs, keeping its divisor safely above zero on the GPU. */
const DEPTH_FLOOR = 1e-20

/** At 1.5 times the focus distance the blur already reaches its maximum. */
const MAX_RELATIVE_DEPTH = 1.5

/** Pixel color and its signed blur in alpha: negative in front of focus, positive behind it. */
type BlurSample = (at: THREE.Node<'vec2'>) => THREE.Node<'vec4'>

interface FocusView {
  near: number
  far: number
  distance: number
  maxRadius: number
}

/** Send bounded ratios to the GPU without moving the focus to a clipping plane. */
export function normalizedFocus({ near, far, distance }: Pick<FocusView, 'near' | 'far' | 'distance'>): { nearRatio: number; nearOverFocus: number } {
  const nearRatio = THREE.MathUtils.clamp(near / far || DEPTH_FLOOR, DEPTH_FLOOR, 1)
  const focus = Number.isNaN(distance) ? near : Math.max(0, distance)
  const nearOverFocus = THREE.MathUtils.clamp(near / focus || 0, 0, MAX_RELATIVE_DEPTH)
  return { nearRatio, nearOverFocus }
}

/** A WebGL2 blit can resolve both attachments. With the implicit MSAA extension, three only resolves color for this target. */
export function canResolvePostDepth(renderer: THREE.WebGPURenderer): boolean {
  if (renderer.coordinateSystem !== THREE.WebGLCoordinateSystem) return false
  const gl = renderer.getContext()
  return typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext &&
    !gl.getExtension('WEBGL_multisampled_render_to_texture')
}

function blurTarget(type: THREE.Texture['type']): THREE.RenderTarget {
  return new THREE.RenderTarget(1, 1, { type, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
}

function tentWeight(radius: THREE.Node<'float'>, offset: THREE.Node<'float'>): THREE.Node<'float'> {
  return max(radius.add(1).sub(offset), 0)
}

/** Sum the weights of the entire 1D tent including the fractional outermost taps. */
function tentTotal(radius: THREE.Node<'float'>): THREE.Node<'float'> {
  const width = radius.add(1)
  const fraction = fract(radius)
  return width.mul(width).add(fraction.mul(float(1).sub(fraction)))
}

/** Filters the composited frame along each axis, before bloom or exposure. */
export class FrameDepthOfField {
  readonly output: THREE.RenderTarget
  private readonly nearRatio = uniform(0.001)
  private readonly nearOverFocus = uniform(1)
  private readonly maxRadius = uniform(0)
  private readonly texel = uniform(new THREE.Vector2(1, 1))
  private readonly horizontal: THREE.RenderTarget
  private readonly focusAlpha: number
  private readonly across: FrameQuad
  private readonly down: FrameQuad

  constructor(private readonly frame: THREE.RenderTarget, depth: THREE.DepthTexture) {
    this.horizontal = blurTarget(frame.texture.type)
    this.output = blurTarget(frame.texture.type)
    // Encode signed blur in alpha, using an exactly storable code for zero blur in LDR and HDR.
    this.focusAlpha = frame.texture.type === THREE.UnsignedByteType ? 128 / 255 : 0.5
    this.across = new FrameQuad(this.material(vec2(this.texel.x, 0), (at) => this.sceneSample(depth, at)))
    this.down = new FrameQuad(this.material(vec2(0, this.texel.y), (at) => {
      const pixel = textureLevel(this.horizontal.texture, at, float(0)).toVar()
      return vec4(pixel.rgb, pixel.a.sub(this.focusAlpha).div(1 - this.focusAlpha))
    }))
  }

  adopt(view: FocusView): void {
    const { nearRatio, nearOverFocus } = normalizedFocus(view)
    this.nearRatio.value = nearRatio
    this.nearOverFocus.value = nearOverFocus
    this.maxRadius.value = view.maxRadius
  }

  draw(renderer: THREE.WebGPURenderer): void {
    const { width, height } = this.frame
    this.horizontal.setSize(width, height)
    this.output.setSize(width, height)
    this.texel.value.set(1 / width, 1 / height)
    const target = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(this.horizontal)
      this.across.render(renderer)
      renderer.setRenderTarget(this.output)
      this.down.render(renderer)
    } finally {
      renderer.setRenderTarget(target)
    }
  }

  dispose(): void {
    this.across.dispose()
    this.down.dispose()
    this.horizontal.dispose()
    this.output.dispose()
  }

  private sceneSample(depth: THREE.DepthTexture, at: THREE.Node<'vec2'>): THREE.Node<'vec4'> {
    // Undo perspective Z in units of the focus distance. The clear depth (z=1) is the far plane.
    const z = textureLevel(depth, at, float(0)).r.toVar()
    const relative = this.nearOverFocus.div(float(1).sub(z).add(z.mul(this.nearRatio)))
    const blur = clamp(relative.sub(1).mul(2), -1, 1)
    return vec4(textureLevel(this.frame.texture, at, float(0)).rgb, blur)
  }

  private material(step: THREE.Node<'vec2'>, sample: BlurSample): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial()
    material.depthTest = false
    material.depthWrite = false
    material.fragmentNode = Fn(() => {
      const at = uv()
      const center = sample(at).toVar()
      const signedRadius = center.a.mul(this.maxRadius).toVar()
      const radius = abs(signedRadius).toVar()
      const nearRadius = max(signedRadius.negate(), 0).toVar()
      const inverseTotal = float(1).div(tentTotal(radius)).toVar()
      const weights = radius.add(1).mul(inverseTotal).toVar()
      const color = center.rgb.mul(weights).toVar()
      // Look as far as any foreground tap could reach, even when the center itself is in focus.
      Loop({ start: int(1), end: int(ceil(this.maxRadius)), condition: '<=' }, ({ i }) => {
        const offset = float(i)
        for (const direction of [-1, 1]) {
          const tap = sample(at.add(step.mul(offset.mul(direction)))).toVar()
          const tapRadius = tap.a.mul(this.maxRadius).toVar()
          const tapNear = max(tapRadius.negate(), 0).toVar()
          // Gather within the shared blur, or across the edge from a blurred foreground center.
          const support = max(nearRadius, min(radius, abs(tapRadius)))
          const gather = tentWeight(support, offset).mul(inverseTotal)
          // A blurrier foreground tap can also spread onto the center using its own tent.
          const spill = tapNear.greaterThan(nearRadius).select(tentWeight(tapNear, offset).div(tentTotal(tapNear)), float(0))
          const weight = max(gather, spill).toVar()
          color.addAssign(tap.rgb.mul(weight))
          weights.addAssign(weight)
        }
      })
      // Fill uncovered weight with the center instead of letting a sliver of foreground take over.
      const filtered = color.add(center.rgb.mul(max(float(1).sub(weights), 0))).div(max(weights, 1))
      return vec4(filtered, center.a.mul(1 - this.focusAlpha).add(this.focusAlpha))
    })()
    return material
  }
}
