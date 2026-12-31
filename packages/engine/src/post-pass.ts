import {
  clamp,
  colorSpaceToWorking,
  dot,
  float,
  length,
  max,
  mix,
  pow,
  texture,
  toneMapping,
  uniform,
  uv,
  vec3,
  vec4,
  workingToColorSpace,
} from 'three/tsl'
import * as THREE from 'three/webgpu'
import { FrameBloom } from './frame-bloom.js'
import { FrameDepthOfField } from './frame-depth-of-field.js'
import { FrameQuad } from './frame-quad.js'
import type { PostEffectsState } from './scene-render-options.js'
import { hexChannels } from './scene-lighting.js'
import { drawLikeCanvas } from './render-output.js'

type CompositeEffects = Pick<PostEffectsState, 'bloom' | 'colorGrade' | 'exposure' | 'gamma' | 'vignette'>

/** The Post Effects' inputs, set every frame from `game.post`. */
interface PostUniforms {
  exposureOn: THREE.UniformNode<'float', number>
  exposure: THREE.UniformNode<'float', number>
  vignetteOn: THREE.UniformNode<'float', number>
  vignetteIntensity: THREE.UniformNode<'float', number>
  vignetteRadius: THREE.UniformNode<'float', number>
  gradeOn: THREE.UniformNode<'float', number>
  tint: THREE.UniformNode<'vec3', THREE.Vector3>
  contrast: THREE.UniformNode<'float', number>
  saturation: THREE.UniformNode<'float', number>
  gammaOn: THREE.UniformNode<'float', number>
  /** 1 / gamma, the power the frame is raised to. */
  gammaPower: THREE.UniformNode<'float', number>
}

/** The least gamma divides by: a gamma of 0 leaves only the channels at their maximum, never a division by 0. */
const GAMMA_FLOOR = 1e-3

function createUniforms(): PostUniforms {
  return {
    exposureOn: uniform(0),
    exposure: uniform(1),
    vignetteOn: uniform(0),
    vignetteIntensity: uniform(0),
    vignetteRadius: uniform(0),
    gradeOn: uniform(0),
    tint: uniform(new THREE.Vector3(1, 1, 1)),
    contrast: uniform(1),
    saturation: uniform(1),
    gammaOn: uniform(0),
    gammaPower: uniform(1),
  }
}

/** What light a pass's frame keeps: high dynamic range or not, and the halo to add to it, if any. */
interface FrameLight {
  hdr: boolean
  bloom?: FrameBloom
}

/**
 * The exposure, on linear light: `frame` holds sRGB values, so it is decoded,
 * multiplied and encoded again. In high dynamic range the bloom is added
 * first, and ACES then rolls the light above white off; without `hdr` a neutral
 * exposure skips the round trip, whose rounding could move a pixel.
 */
function exposed(frame: THREE.Node<'vec4'>, u: PostUniforms, { hdr, bloom }: FrameLight): THREE.Node<'vec3'> {
  const linear = colorSpaceToWorking(frame, THREE.SRGBColorSpace)
  if (hdr) {
    const light = bloom ? linear.add(bloom) : linear
    return workingToColorSpace(toneMapping(THREE.ACESFilmicToneMapping, u.exposure, light), THREE.SRGBColorSpace).rgb
  }
  return mix(frame.rgb, workingToColorSpace(linear.mul(u.exposure), THREE.SRGBColorSpace).rgb, u.exposureOn)
}

/**
 * The single full-screen pass of the Post Effects (issue #78 CA-11): it reads
 * the frame from the target, already in the canvas's sRGB values, adds the
 * bloom, if any, exposes it, grades it — tint, then saturation around
 * Rec. 709 luma, then contrast around mid grey —, darkens it towards the
 * corners and applies the gamma last. Its output is the canvas's sRGB value.
 */
function createPostMaterial(scene: THREE.Texture, u: PostUniforms, light: FrameLight): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial()
  // Already the canvas's sRGB values (drawLikeCanvas): graded as they would show.
  const display = exposed(texture(scene, uv()), u, light)
  const tinted = display.mul(u.tint)
  const luma = dot(tinted, vec3(0.2126, 0.7152, 0.0722))
  const saturated = mix(vec3(luma, luma, luma), tinted, u.saturation)
  const graded = saturated.sub(0.5).mul(u.contrast).add(0.5)
  const color = mix(display, graded, u.gradeOn)
  // 0 at the centre, 1 at the corners.
  const distance = length(uv().sub(0.5).mul(2)).div(Math.SQRT2)
  const ramp = clamp(distance.sub(u.vignetteRadius).div(max(float(1).sub(u.vignetteRadius), 1e-3)), 0, 1)
  const eased = ramp.mul(ramp).mul(float(3).sub(ramp.mul(2)))
  const vignette = float(1).sub(u.vignetteIntensity.mul(eased).mul(u.vignetteOn))
  const shown = clamp(color.mul(vignette), vec3(0, 0, 0), vec3(1, 1, 1))
  material.fragmentNode = vec4(mix(shown, pow(shown, u.gammaPower), u.gammaOn), 1)
  material.depthTest = false
  material.depthWrite = false
  return material
}

/**
 * The Post Effects' render target and pass: the frame is drawn into `target`
 * exactly as onto the canvas — 8-bit but for `hdr`, sRGB-encoded, blending on
 * sRGB values (ADR 0025's canvas path) — at the light-map resolution with
 * nearest upscale (E2), then `draw` writes it to the canvas through the
 * effects. A half-float linear target drew nothing on CI's headless Linux
 * WebGPU (PR #150), and it changed every translucent edge. A pixel-perfect frame (ADR 0040) uses
 * the same pass with `samples: 0`: it is the low-resolution frame itself, so
 * a sprite's edge covers a frame pixel or does not, never half of one.
 *
 * `hdr` (issue #434) keeps the same sRGB encoding in a half-float target, so
 * light above white is stored as values above 1 and every edge still blends as
 * on the canvas. An effect that reads `target`, such as the bloom, decodes it
 * to linear. That target draws on headless Linux WebGPU both on SwiftShader
 * and on a real GPU (AMD RADV), checked in Chrome 157 with three 0.187.
 *
 * The bloom (issue #442) has a quad of its own, built the first time a frame
 * has one: a frame without it keeps its shader and its passes.
 */
export class PostPass {
  readonly target: THREE.RenderTarget
  private readonly uniforms = createUniforms()
  private readonly quad: FrameQuad
  private readonly source: THREE.RenderTarget
  private readonly filter: FrameDepthOfField | null
  private bloom: { halo: FrameBloom; quad: FrameQuad } | null = null

  /**
   * `samples` is the target's MSAA. The Post Effects take the canvas's own (4 with `antialias`, else 0): geometry edges
   * match the frame without post, unless the backend needs one sample for `readableDepth`.
   * `hdr` is the half-float target with ACES tone mapping.
   */
  constructor({ samples, hdr = false, readableDepth = false }: { samples: number; hdr?: boolean; readableDepth?: boolean }) {
    const depthTexture = readableDepth ? new THREE.DepthTexture(1, 1) : null
    const filter = readableDepth ? THREE.LinearFilter : THREE.NearestFilter
    this.target = drawLikeCanvas(
      new THREE.RenderTarget(1, 1, {
        type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
        minFilter: filter,
        magFilter: filter,
        depthBuffer: true,
        ...(depthTexture ? { depthTexture } : {}),
        samples,
      }),
    )
    this.filter = depthTexture ? new FrameDepthOfField(this.target, depthTexture) : null
    this.source = this.filter?.output ?? this.target
    this.quad = new FrameQuad(createPostMaterial(this.source.texture, this.uniforms, { hdr }))
  }

  focus(view: Parameters<FrameDepthOfField['adopt']>[0]): void {
    this.filter?.adopt(view)
  }

  /** Sizes the target for this frame. */
  resize(width: number, height: number): void {
    if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height)
  }

  /** Draws the target to whatever is bound now (the canvas), with this frame's effects. */
  draw(renderer: THREE.WebGPURenderer, effects: CompositeEffects): void {
    this.setBrightness(effects)
    this.setVignette(effects.vignette)
    this.setColorGrade(effects.colorGrade)
    this.filter?.draw(renderer)
    this.quadFor(effects.bloom).render(renderer)
  }

  /** The quad that draws this frame. Only a frame in high dynamic range ever has a bloom (`GamePost`). */
  private quadFor(effect: PostEffectsState['bloom']): FrameQuad {
    if (!effect) return this.quad
    this.bloom ??= this.createBloom()
    this.bloom.halo.adopt(effect)
    return this.bloom.quad
  }

  private createBloom(): { halo: FrameBloom; quad: FrameQuad } {
    const halo = new FrameBloom(this.source)
    return { halo, quad: new FrameQuad(createPostMaterial(this.source.texture, this.uniforms, { hdr: true, bloom: halo })) }
  }

  private setBrightness({ exposure, gamma }: Pick<CompositeEffects, 'exposure' | 'gamma'>): void {
    const u = this.uniforms
    u.exposureOn.value = exposure === 1 ? 0 : 1
    u.exposure.value = exposure
    u.gammaOn.value = gamma === 1 ? 0 : 1
    u.gammaPower.value = 1 / Math.max(gamma, GAMMA_FLOOR)
  }

  private setVignette(vignette: PostEffectsState['vignette']): void {
    const u = this.uniforms
    u.vignetteOn.value = vignette ? 1 : 0
    u.vignetteIntensity.value = vignette ? vignette.intensity : 0
    u.vignetteRadius.value = vignette ? vignette.radius : 0
  }

  private setColorGrade(grade: PostEffectsState['colorGrade']): void {
    const u = this.uniforms
    const neutral = { tint: '#ffffff', contrast: 1, saturation: 1 }
    const { tint, contrast, saturation } = grade ?? neutral
    u.gradeOn.value = grade ? 1 : 0
    const [r, g, b] = hexChannels(tint)
    u.tint.value.set(r, g, b)
    u.contrast.value = contrast
    u.saturation.value = saturation
  }

  dispose(): void {
    this.target.dispose()
    this.filter?.dispose()
    this.quad.dispose()
    this.bloom?.quad.dispose()
    this.bloom?.halo.dispose()
    this.bloom = null
  }
}
