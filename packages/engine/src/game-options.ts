// What a Game is built from (GameOptions) and the types beside it: its
// resolution, the scene catalog it registers, its per-step callbacks and the
// persisted parameter overrides. A new Game option is declared here.
import type * as THREE from 'three/webgpu'
import type { ModelBackend } from './assets/model-backend.js'
import type { TextureBackend } from './assets/texture-backend.js'
import type { AudioBackend } from './audio/backend.js'
import type { InputBindings } from './input.js'
import type { PhysicsBackend } from './physics-3d/rapier-module.js'
import type { PlatformBackend } from './platform/platform-backend.js'
import type { SaveOptions } from './saves/saves.js'
import type { SceneJson, SceneRegistry } from './scene.js'
import type { StatValue } from './stats.js'
import type { TouchControlsMode } from './touch-controls.js'

/** Fixed game resolution: the view keeps this aspect, letterboxed. */
export interface GameResolution {
  width: number
  height: number
}

export interface GameOptions {
  /** Canvas the game draws into. */
  canvas: HTMLCanvasElement
  /** Scene background color. */
  background?: THREE.ColorRepresentation
  /** Visible world height in units; the 2D camera frames this. */
  viewHeight?: number
  /** Fixed resolution (from the project's game.json); absent = fill the canvas. */
  resolution?: GameResolution
  /**
   * Whether the canvas and the Post Effects smooth geometry edges with MSAA; `true` by default. Chosen when the
   * game starts. `false` saves GPU time, and sprites with soft transparent edges look the same without it.
   */
  antialias?: boolean
  /**
   * The most drawing-buffer pixels per CSS pixel the game draws, however dense the screen: a number greater than 0,
   * 2 by default. A lower cap saves GPU time on phones; `game.maxPixelRatio` changes it while the game runs.
   */
  maxPixelRatio?: number
  /**
   * Whether a scene draws its entities, its particles and its camera between their last two Simulation Steps, so
   * movement looks even on a display faster than 60 Hz and in slow motion; `false` by default. In a 2D scene it moves
   * their position, and in a 3D one their rotation too, and the skeleton of each animated Model in view. It draws up to
   * one step behind: 17 ms, or that divided by `game.time.scale`. Only the picture changes: every place and every pose
   * the game reads is still the last step's. An entity that goes to another place at once says so with
   * `entity.markTeleport()`.
   */
  interpolate?: boolean
  /** Control overrides (action → key, `Gamepad:`, `Mouse:` and `Touch:` codes) on top of the defaults. */
  bindings?: Readonly<InputBindings>
  /** Radial stick dead zone of `game.input`, in [0, 1); absent or invalid means 0.2 (ADR 0023). */
  gamepadDeadZone?: number
  /** When the on-screen touch controls show (ADR 0045): with touch input (`'auto'`, the default), `'always'` or `'never'`. */
  touchControls?: TouchControlsMode
  /** Initial stat values (points, lives…) from the project's stats.json. */
  stats?: Record<string, StatValue>
  /**
   * Replaces the real WebAudio implementation (ADR 0013) — mainly for a
   * project's own tests, since `happy-dom` has no AudioContext, AudioBuffer
   * or GainNode at all. Defaults to the real backend either way; `game.audio`
   * always exists, and the real AudioContext is constructed lazily, at the
   * first unlock (CA-6), never eagerly here.
   */
  audio?: AudioBackend
  /**
   * Replaces the real `THREE.TextureLoader` implementation behind
   * `game.assets` (ADR 0013's seam, applied to textures — ADR 0019), mainly
   * for a project's own tests: `happy-dom` decodes no images. Defaults to
   * the real backend either way; `game.assets` always exists.
   */
  textures?: TextureBackend
  /** Replaces the real `GLTFLoader` implementation behind `game.assets.model` (the same seam, for glTF). */
  models?: ModelBackend
  /**
   * Where Rapier comes from for a 3D scene (ADR 0013's seam, applied to
   * physics): resolves to the initialized module. Defaults to the real
   * dynamic import, which only a 3D scene triggers; a project's own tests
   * pass the module they initialized once, or a rejecting stub.
   */
  physics?: PhysicsBackend
  /** 3D Route scheduling; both values are counted in Simulation Steps, not rendered frames. */
  navigation3d?: {
    /** Searches per step with more than two route followers: integer 1–4, default 1. */
    searches?: number
    /** Steps before retrying an unreachable goal: positive safe integer, default 60. */
    retrySteps?: number
  }
  /**
   * The host platform behind `quit`, `setFullscreen` and `achievements`
   * (ADR 0032, the seam ADR 0013 describes): the desktop shell's bridge when
   * `window.waicaDesktop` exists, otherwise the browser. A project's own
   * tests pass a fake.
   */
  platform?: PlatformBackend
  /** Where saves are kept, their namespace, the game's save version and its migrations (ADR 0037). */
  saves?: SaveOptions
}

export type UpdateFn = (dt: number) => void

/** The Project's scenes by name (a file's stem), plus the registry shared by all of them. */
export interface SceneCatalog {
  scenes: Record<string, SceneJson>
  registry: SceneRegistry
}

/** Persisted overrides: entity → componentName → prop → value. */
export type ParamOverrides = Record<
  string,
  Record<string, Record<string, number | boolean | string | string[]>>
>
