// Test support for frames drawn between two Simulation Steps (GameOptions.interpolate),
// excluded from builds. The test files mock three's WebGPURenderer with
// test-renderer.ts; this plays a scene on a simulated 144 Hz display and
// reports where each frame drew things.
import { afterEach, beforeEach, vi } from 'vitest'
import type { OrthographicSceneCameraJson } from './camera.js'
import { Component } from './component.js'
import { installParticleTestDom, particleCenters, particleMeshes } from './components/test-particle-emitter.js'
import { frameMs } from './fixed-step-test-support.js'
import { Game } from './game.js'
import type { GameOptions } from './game-options.js'
import { loadScene, type SceneJson, type SceneRegistry } from './scene.js'
import { fakeRendering, lastFakeRenderer, resetFakeRendering } from './test-renderer.js'
import { defined, match } from './test-support.js'

const HZ = 144
/** The part of a Simulation Step one frame of the display lasts. */
export const STEP_PER_FRAME = 60 / HZ

export interface Point {
  readonly x: number
  readonly y: number
}

/** Where one frame drew things, read while it was being drawn. */
export interface Shot {
  readonly camera: Point
  readonly entities: Readonly<Record<string, Point>>
  /** The x and y of each particle's centre, one after the other. */
  readonly particles: readonly number[]
  /** `game.stepFraction` as an `onFrame` hook of that frame read it. */
  readonly fraction: number
}

export interface Show {
  readonly game: Game
  /** Plays the next `count` frames of the display and returns what each one drew. */
  frames(count: number): Shot[]
}

/** Moves at a constant speed, in units per Simulation Step. */
export class Runner extends Component {
  static override componentName = 'Runner'
  dx = 0
  dy = 0
  override onUpdate(): void {
    this.entity.position.x += this.dx
    this.entity.position.y += this.dy
  }
}

/** Runs `work` once, in the component updates of the next step: before the camera moves. */
export class Once extends Component {
  static override componentName = 'Once'
  work: (() => void) | null = null
  override onUpdate(): void {
    const { work } = this
    this.work = null
    work?.()
  }
}

/** A camera that is on the Hero, or on `follow`, at the end of every step. */
export const tightCamera = (follow = 'Hero'): OrthographicSceneCameraJson =>
  ({ follow, deadzoneWidth: 0, deadzoneHeight: 0, lookahead: 0, smoothing: 1e6 })

const opened: Game[] = []

export const pointOf = ({ x, y }: Point): Point => ({ x, y })

function shotOf(game: Game, fraction: number): Shot {
  return {
    camera: pointOf(game.camera.position),
    entities: Object.fromEntries(game.entities.map((entity) => [entity.name, pointOf(entity.node.position)])),
    particles: particleMeshes(game).flatMap(particleCenters),
    fraction,
  }
}

/** Starts a Game with `scene` loaded and its renderer ready; `interpolate` is on unless `options` says otherwise. */
export async function play(
  scene: SceneJson,
  components: SceneRegistry['components'] = {},
  options: Partial<GameOptions> = {},
): Promise<Show> {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, interpolate: true, ...options })
  opened.push(game)
  const renderer = lastFakeRenderer()
  loadScene(game, scene, { components: { Runner, ...components } })
  await game.ready()
  const shots: Shot[] = []
  let fraction = Number.NaN
  game.onFrame(() => {
    fraction = game.stepFraction
  })
  fakeRendering.onRender = () => shots.push(shotOf(game, fraction))
  game.start()
  let frame = 0
  const nextFrame = (): Shot => {
    if (!renderer.loop) throw new Error('the Game installed no frame callback')
    renderer.loop(frame * frameMs(HZ))
    frame += 1
    return defined(shots.splice(0).at(-1), 'a drawn frame')
  }
  return { game, frames: (count) => Array.from({ length: count }, nextFrame) }
}

/** How far something went from each shot to the next. */
export function travels(shots: readonly Shot[], of: (shot: Shot) => Point): Point[] {
  return shots.slice(1).map((shot, index) => {
    const from = of(defined(shots[index]))
    const to = of(shot)
    return { x: to.x - from.x, y: to.y - from.y }
  })
}

/** Where `name` was drawn in a shot. */
export const drawnAt = (name: string) => (shot: Shot): Point => defined(shot.entities[name], name)

/** A point as `toEqual` compares one that went through float arithmetic. */
export const near = ({ x, y }: Point): unknown => ({ x: match.closeTo(x, 9), y: match.closeTo(y, 9) })

/** Gives `work` to the Hero's `Once`. */
export const once = (game: Game, work: () => void): void => {
  defined(defined(game.find('Hero')).get(Once)).work = work
}

/** Runs `work` once, in the host's callback at the end of the next Simulation Step. */
export function atStepEnd(game: Game, work: () => void): void {
  const off = game.onUpdate(() => {
    off()
    work()
  })
}

/** When a game may move something: what takes `work` runs it then. */
export const MOMENTS = [
  { moment: 'in a component’s update', when: once },
  { moment: 'in the host’s update, after the camera moved', when: atStepEnd },
  { moment: 'between frames', when: (_game: Game, work: () => void) => work() },
]

/** A clean DOM and fake renderer around every test, whose Games it disposes. */
export function useStepInterpolationEnvironment(): void {
  beforeEach(() => {
    resetFakeRendering()
    installParticleTestDom()
  })
  afterEach(() => {
    for (const game of opened.splice(0)) game.dispose()
    vi.unstubAllGlobals()
  })
}
