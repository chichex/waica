import { patchDepthOfField, type DepthOfFieldEffect } from './depth-of-field-options.js'
import {
  resolveAmbientOcclusion,
  resolveBloom,
  resolveColorGrade,
  resolveExposure,
  resolveGamma,
  resolvePostEffects,
  resolveVignette,
  type AmbientOcclusionEffect,
  type BloomEffect,
  type ColorGradeEffect,
  type PostEffectsState,
  type VignetteEffect,
} from './scene-render-options.js'
import { resolveSceneSpace } from './scene-space.js'
import type { SceneRenderJson } from './scene.js'

/**
 * `game.post` (issue #78): the live scene's Post Effects — a vignette, a
 * color grade, an exposure, a gamma and, in a 3D scene, high dynamic range,
 * the bloom that needs it, ambient occlusion and depth of field — each off unless its
 * scene declares it or a game turns it on; high dynamic range only its scene
 * can. With any on but ambient occlusion, the finished frame goes through
 * PostPass; ambient occlusion is applied by the scene materials. Camera
 * Effects (ADR 0020) sit above and are never altered. Post Effects die with their scene.
 */
export class GamePost {
  private state: PostEffectsState = resolvePostEffects(undefined)
  /** Whether the live scene is a 3D one. */
  private threeD = false
  /** The effects this scene cannot have that were already reported. */
  private readonly refused = new Set<string>()

  /** The vignette now, a copy; null when off. */
  get vignette(): VignetteEffect | null {
    const { vignette } = this.state
    return vignette ? { ...vignette } : null
  }

  /**
   * Turns the vignette off with null, or changes it field by field over the
   * current one (absent fields take their defaults when it was off), clamped to 0..1.
   */
  set vignette(value: Partial<VignetteEffect> | null) {
    this.state = { ...this.state, vignette: value ? resolveVignette({ ...this.state.vignette, ...value }) : null }
  }

  /** The color grade now, a copy; null when off. */
  get colorGrade(): ColorGradeEffect | null {
    const { colorGrade } = this.state
    return colorGrade ? { ...colorGrade } : null
  }

  /**
   * Turns the color grade off with null, or changes it field by field over the
   * current one (absent fields neutral when it was off), clamped — like
   * `game.lighting.ambient`, so a tween of one field keeps the others.
   */
  set colorGrade(value: Partial<ColorGradeEffect> | null) {
    this.state = { ...this.state, colorGrade: value ? resolveColorGrade({ ...this.state.colorGrade, ...value }) : null }
  }

  /**
   * Whether the scene is drawn in high dynamic range with ACES tone mapping.
   * Its scene decides it at load, and only a 3D one can: a change would
   * rebuild the target and recompile every material in the middle of play.
   */
  get hdr(): boolean {
    return this.state.hdr
  }

  /** The bloom now, a copy; null when off. */
  get bloom(): BloomEffect | null {
    const { bloom } = this.state
    return bloom ? { ...bloom } : null
  }

  /**
   * Turns the bloom off with null, or changes it field by field over the
   * current one (absent fields take their defaults when it was off), clamped.
   * Without high dynamic range the frame keeps no light above white: the
   * bloom stays off, with one warning per scene.
   */
  set bloom(value: Partial<BloomEffect> | null) {
    const bloom = value ? resolveBloom({ ...this.state.bloom, ...value }) : null
    if (bloom && !this.state.hdr) this.refuse('bloom', 'a 3D scene that declares render.post.hdr: true')
    else this.state = { ...this.state, bloom }
  }

  /** The ambient occlusion now, a copy; null when off. */
  get ambientOcclusion(): AmbientOcclusionEffect | null {
    const { ambientOcclusion } = this.state
    return ambientOcclusion ? { ...ambientOcclusion } : null
  }

  /**
   * Turns the ambient occlusion off with null, or changes it field by field
   * over the current one (absent fields take their defaults when it was off),
   * clamped. Going on or off, an intensity or a radius of 0 included,
   * compiles the scene's materials again. A 2D scene has none: it stays off,
   * with one warning per scene.
   */
  set ambientOcclusion(value: Partial<AmbientOcclusionEffect> | null) {
    const ambientOcclusion = value ? resolveAmbientOcclusion({ ...this.state.ambientOcclusion, ...value }) : null
    if (ambientOcclusion && !this.threeD) this.refuse('ambientOcclusion', 'a 3D scene')
    else this.state = { ...this.state, ambientOcclusion }
  }

  /** The configured depth of field, a copy; null when off. */
  get depthOfField(): DepthOfFieldEffect | null {
    const { depthOfField } = this.state
    return depthOfField ? { ...depthOfField } : null
  }

  /** Updates a field at a time in 3D. Null turns it off; a null focus distance follows the camera again. */
  set depthOfField(value: Partial<DepthOfFieldEffect> | null) {
    if (value !== null && !this.threeD) {
      this.refuse('depthOfField', 'a 3D scene')
      return
    }
    const effect = patchDepthOfField(value, this.state.depthOfField ?? null)
    if (effect) this.state.depthOfField = effect
    else delete this.state.depthOfField
  }

  private refuse(effect: string, needs: string): void {
    if (this.refused.has(effect)) return
    this.refused.add(effect)
    console.warn(`[waica] post.${effect} needs ${needs}; it is ignored`)
  }

  /** The multiplier of the frame's light: 1 leaves it unchanged. */
  get exposure(): number {
    return this.state.exposure
  }

  /** Clamped to 0..8, by the scene's own rule: a value that is not finite is the neutral 1. */
  set exposure(value: number) {
    this.state = { ...this.state, exposure: resolveExposure(value) }
  }

  /** The midtones' brightness: 1 leaves them unchanged, above 1 brightens them. */
  get gamma(): number {
    return this.state.gamma
  }

  /** Clamped to 0..4, by the scene's own rule: a value that is not finite is the neutral 1. */
  set gamma(value: number) {
    this.state = { ...this.state, gamma: resolveGamma(value) }
  }

  /** Whether any Post Effect that needs the finished frame is on: every one but the ambient occlusion. */
  get active(): boolean {
    const { vignette, colorGrade, hdr, exposure, gamma, depthOfField } = this.state
    return vignette !== null || colorGrade !== null || hdr || exposure !== 1 || gamma !== 1 || (depthOfField?.maxRadius ?? 0) > 0
  }

  /** Adopts a scene's `render.post`, replacing whatever the previous scene left. Called by Game. */
  loadScene(render: SceneRenderJson | undefined): void {
    const declared = resolvePostEffects(render?.post)
    this.threeD = resolveSceneSpace(render) === '3d'
    this.state = { ...declared, hdr: declared.hdr && this.threeD, bloom: null, ambientOcclusion: null }
    if (!this.threeD) delete this.state.depthOfField
    this.refused.clear()
    this.bloom = declared.bloom
    this.ambientOcclusion = declared.ambientOcclusion
  }

  /** Every effect off again. */
  unloadScene(): void {
    this.loadScene(undefined)
  }
}
