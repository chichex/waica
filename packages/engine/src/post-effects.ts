import {
  resolveBloom,
  resolveColorGrade,
  resolveExposure,
  resolveGamma,
  resolvePostEffects,
  resolveVignette,
  type BloomEffect,
  type ColorGradeEffect,
  type PostEffectsState,
  type VignetteEffect,
} from './scene-render-options.js'
import { resolveSceneSpace } from './scene-space.js'
import type { SceneRenderJson } from './scene.js'

/**
 * `game.post` (issue #78): the live scene's Post Effects — a vignette, a
 * color grade, an exposure, a gamma and, in a 3D scene, high dynamic range
 * and the bloom that needs it — each off unless its scene declares it or a
 * game turns it on; high dynamic range only its scene can. With any on, the
 * frame renders through a render target and one full-screen pass; with all
 * off, it draws straight to the canvas. Camera Effects (ADR 0020) sit
 * above and are never altered. They die with their scene.
 */
export class GamePost {
  private state: PostEffectsState = resolvePostEffects(undefined)
  /** Whether this scene's bloom without high dynamic range was already reported. */
  private bloomRefused = false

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
    if (bloom && !this.state.hdr) this.refuseBloom()
    else this.state = { ...this.state, bloom }
  }

  private refuseBloom(): void {
    if (this.bloomRefused) return
    this.bloomRefused = true
    console.warn('[waica] post.bloom needs a 3D scene that declares render.post.hdr: true; it is ignored')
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

  /** Whether any Post Effect is on. */
  get active(): boolean {
    const { vignette, colorGrade, hdr, exposure, gamma } = this.state
    return vignette !== null || colorGrade !== null || hdr || exposure !== 1 || gamma !== 1
  }

  /** Adopts a scene's `render.post`, replacing whatever the previous scene left. Called by Game. */
  loadScene(render: SceneRenderJson | undefined): void {
    const declared = resolvePostEffects(render?.post)
    this.state = { ...declared, hdr: declared.hdr && resolveSceneSpace(render) === '3d', bloom: null }
    this.bloomRefused = false
    this.bloom = declared.bloom
  }

  /** Every effect off again. */
  unloadScene(): void {
    this.loadScene(undefined)
  }
}
