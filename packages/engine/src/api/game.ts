// The Game, its options and its loop: fixed Simulation Steps, Game Time and events.
export { Game } from '../game.js'
export type {
  GameOptions,
  GameResolution,
  SceneCatalog,
  UpdateFn,
  ParamOverrides,
} from '../game-options.js'
export { SIMULATION_STEP, SIMULATION_TIME_EPSILON } from '../fixed-step.js'
export { GameTime, advanceGameTime } from '../game-time.js'
export type { EasingName, TimerHandle, TimerOptions, TweenOptions } from '../game-time.js'
export { Emitter } from '../events.js'
