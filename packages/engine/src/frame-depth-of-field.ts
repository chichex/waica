import { abs, clamp, float, Fn, If, max, texture, uniform, uv, vec2, vec4 } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { FrameQuad } from './frame-quad.js'

/** The smallest near/far ratio the filter reconstructs, keeping its divisor safely above zero on the GPU. */
const DEPTH_FLOOR = 1e-20

/** Fixed pattern in pixels, scaled by the blur: a centre sample and two rings, no frame-to-frame jitter. */
const TAPS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [Math.SQRT1_2, Math.SQRT1_2], [-Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2], [-Math.SQRT1_2, -Math.SQRT1_2],
  [0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45],
] as const

interface FocusView {
  near: number
  far: number
  distance: number
  maxRadius: number
}

/** Work in fractions of the far plane, never passing an unbounded world distance to a GPU float. */
export function normalizedFocus({ near, far, distance }: Pick<FocusView, 'near' | 'far' | 'distance'>): { nearRatio: number; focus: number } {
  const nearRatio = THREE.MathUtils.clamp(near / far || DEPTH_FLOOR, DEPTH_FLOOR, 1)
  const focus = THREE.MathUtils.clamp((Number.isNaN(distance) ? near : distance) / far || nearRatio, nearRatio, 1)
  return { nearRatio, focus }
}

/** A WebGL2 blit can resolve both attachments. With the implicit MSAA extension, three only resolves color for this target. */
export function canResolvePostDepth(renderer: THREE.WebGPURenderer): boolean {
  if (renderer.coordinateSystem !== THREE.WebGLCoordinateSystem) return false
  const gl = renderer.getContext()
  return typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext &&
    !gl.getExtension('WEBGL_multisampled_render_to_texture')
}

/** Filters a composited frame using its own depth, leaving the sharp pixels alone, before bloom or exposure. */
export class FrameDepthOfField {
  readonly output: THREE.RenderTarget
  private readonly nearRatio = uniform(0.001)
  private readonly focus = uniform(1)
  private readonly maxRadius = uniform(0)
  private readonly texel = uniform(new THREE.Vector2(1, 1))
  private readonly quad: FrameQuad

  constructor(private readonly frame: THREE.RenderTarget, depth: THREE.DepthTexture) {
    this.output = new THREE.RenderTarget(1, 1, {
      type: frame.texture.type, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    })
    this.quad = new FrameQuad(this.material(depth))
  }

  adopt(view: FocusView): void {
    const { nearRatio, focus } = normalizedFocus(view)
    this.nearRatio.value = nearRatio
    this.focus.value = focus
    this.maxRadius.value = view.maxRadius
  }

  draw(renderer: THREE.WebGPURenderer): void {
    const { width, height } = this.frame
    this.output.setSize(width, height)
    this.texel.value.set(1 / width, 1 / height)
    const target = renderer.getRenderTarget()
    renderer.setRenderTarget(this.output)
    try {
      this.quad.render(renderer)
    } finally {
      renderer.setRenderTarget(target)
    }
  }

  dispose(): void {
    this.quad.dispose()
    this.output.dispose()
  }

  private material(depth: THREE.DepthTexture): THREE.MeshBasicNodeMaterial {
    const material = new THREE.MeshBasicNodeMaterial()
    material.depthTest = false
    material.depthWrite = false
    material.fragmentNode = Fn(() => {
      const at = uv()
      const z = texture(depth, at).r.toVar()
      // Undo perspective Z. With no depth writer (including the sky), z=1, the far plane.
      const view = this.nearRatio.div(float(1).sub(z).add(z.mul(this.nearRatio)))
      const separation = abs(view.sub(this.focus)).div(max(this.focus.mul(0.5), DEPTH_FLOOR))
      const radius = clamp(separation, 0, 1).mul(this.maxRadius).toVar()
      const color = texture(this.frame.texture, at).toVar()
      If(radius.greaterThan(0.25), () => {
        const step = this.texel.mul(radius).toVar()
        for (const [x, y] of TAPS) {
          // Explicit LOD: implicit derivatives are not valid in a per-pixel branch on WebGPU.
          color.addAssign(texture(this.frame.texture, at.add(step.mul(vec2(x, y)))).level(float(0)))
        }
        color.divAssign(TAPS.length + 1)
      })
      return vec4(color.rgb, 1)
    })()
    return material
  }
}
