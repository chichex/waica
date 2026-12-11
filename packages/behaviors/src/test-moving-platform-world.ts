import {
  Game,
  loadScene,
  Solid,
  StateMachine,
  type Entity,
  type SceneComponentJson,
  type SceneEntityJson,
} from '@waica/engine'
import { Health } from './health.js'
import { MovingPlatform } from './moving-platform.js'
import { PlatformerMotor } from './platformer-motor.js'
import { PLAYER_STATE_GRAPH } from './player-states.js'

/** Where the player's center rests on a surface whose top is at `top` (hitbox height 0.95). */
export const standingOn = (top: number): number => top + 0.475

/** A real paused Game holding `entities`, stepped one Simulation Step at a time. */
export interface MovingPlatformWorld {
  game: Game
  step(frames?: number, each?: () => void): void
  find(name: string): Entity
}

const games: Game[] = []

/** Disposes every world built since the last call. */
export function disposeWorlds(): void {
  for (const game of games.splice(0)) game.dispose()
}

/** Loads `entities` into a real Game with the platformer's bindings and the components moving platforms need. */
export function movingPlatformWorld(entities: SceneEntityJson[]): MovingPlatformWorld {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({
    canvas,
    bindings: { left: ['KeyA'], right: ['KeyD'], jump: ['Space'], down: ['KeyS'] },
  })
  games.push(game)
  const components = { Solid, StateMachine, Health, PlatformerMotor, MovingPlatform }
  loadScene(game, { waicaScene: 3, entities }, { components, prefabs: {} })
  const runFrame = (game as unknown as { runFrame(steps: number): void }).runFrame.bind(game)
  return {
    game,
    step(frames = 1, each) {
      for (let frame = 0; frame < frames; frame++) {
        runFrame(1)
        each?.()
      }
    },
    find(name) {
      const entity = game.find(name)
      if (!entity) throw new Error(`no entity named ${name}`)
      return entity
    },
  }
}

/** A static Solid centered at `at`. */
export function solidAt(name: string, at: [number, number], props: Record<string, unknown>): SceneEntityJson {
  return { name, position: at, components: [{ type: 'Solid', props }] }
}

/** Where a test platform starts, its Solid's props (null for none) and its MovingPlatform's. */
export interface TestPlatform {
  at: [number, number]
  solid: Record<string, unknown> | null
  platform: Record<string, unknown>
}

/** A Solid at `at` moved by a MovingPlatform. */
export function platformAt(name: string, { at, solid, platform }: TestPlatform): SceneEntityJson {
  const components: SceneComponentJson[] = [{ type: 'MovingPlatform', props: platform }]
  if (solid) components.unshift({ type: 'Solid', props: solid })
  return { name, position: at, components }
}

/** The stock platformer player, with 3 Health, centered at (x, y). */
export function playerAt(x: number, y: number): SceneEntityJson {
  return {
    name: 'Player',
    position: [x, y],
    components: [
      { type: 'PlatformerMotor' },
      {
        type: 'StateMachine',
        props: { role: 'player', initial: PLAYER_STATE_GRAPH.initial, states: structuredClone(PLAYER_STATE_GRAPH.states) },
      },
      { type: 'Health', props: { max: 3 } },
    ],
  }
}
