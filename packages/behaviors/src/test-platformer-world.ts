import {
  SIMULATION_STEP,
  Solid,
  THREE,
  type CollisionPoint,
  type Entity,
  type Game,
  type StateContext,
} from '@waica/engine'
import { PlatformerMotor } from './platformer-motor.js'
import { playerUpdate } from './player-states.js'

/** What a test Solid is: its center and size, and optionally its polygon and one-way flag. */
export interface TestSolid {
  x: number
  y: number
  width: number
  height: number
  points?: CollisionPoint[]
  oneWay?: boolean
}

/** A PlatformerMotor over a minimal fake Game: Solids and held/pressed actions, nothing else. */
export interface PlatformerWorld {
  motor: PlatformerMotor
  addSolid(spec: TestSolid): Solid
  /** Holds these actions; `jump` also counts as just pressed on the next frame only. */
  hold(...actions: string[]): void
  release(...actions: string[]): void
  /** Runs the motor's tick and the player role's body update once per Simulation Step; no state machine. */
  run(frames: number, each?: (frame: number) => void): void
}

/** The right triangle rising to the right, in normalized polygon coordinates. */
export const RAMP_UP_RIGHT: CollisionPoint[] = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
]

/** The right triangle rising to the left. */
export const RAMP_UP_LEFT: CollisionPoint[] = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [-0.5, 0.5],
]

function makeSolid(game: Game, spec: TestSolid): { solid: Solid; entity: Entity } {
  const solid = new Solid()
  const entity = {
    game,
    position: new THREE.Vector3(spec.x, spec.y, 0),
    scale: new THREE.Vector3(1, 1, 1),
    components: [solid],
    get: (Class: unknown) => (Class === Solid ? solid : undefined),
  } as unknown as Entity
  solid.entity = entity
  solid.game = game
  solid.width = spec.width
  solid.height = spec.height
  if (spec.points) {
    solid.shape = 'polygon'
    solid.points = spec.points
  }
  solid.oneWay = spec.oneWay ?? false
  return { solid, entity }
}

/** The fake Input: held actions, and a jump press that lasts until consumed or the frame ends. */
function makeInput(held: Set<string>, pressed: Set<string>) {
  return {
    justPressed: (action: string) => pressed.has(action),
    held: (action: string) => held.has(action),
    consume: (action: string) => pressed.delete(action),
    axis: () => (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0),
  }
}

function makeMotor(game: Game, x: number, y: number): PlatformerMotor {
  const motor = new PlatformerMotor()
  motor.entity = {
    game,
    position: new THREE.Vector3(x, y, 0),
    scale: new THREE.Vector3(1, 1, 1),
    get: (Class: unknown) => (Class === PlatformerMotor ? motor : undefined),
  } as unknown as Entity
  motor.game = game
  return motor
}

/** A motor standing at (x, y) in an otherwise empty world. */
export function makePlatformerWorld(x = 0, y = 0): PlatformerWorld {
  const entities: Entity[] = []
  const held = new Set<string>()
  const pressed = new Set<string>()
  const game = { entities, input: makeInput(held, pressed) } as unknown as Game
  const motor = makeMotor(game, x, y)
  const context = { entity: motor.entity, game, fsm: { signal: () => {} } } as unknown as StateContext
  return {
    motor,
    addSolid(spec) {
      const { solid, entity } = makeSolid(game, spec)
      entities.push(entity)
      return solid
    },
    hold(...actions) {
      for (const action of actions) {
        if (action === 'jump' && !held.has(action)) pressed.add(action)
        held.add(action)
      }
    },
    release: (...actions) => actions.forEach((action) => held.delete(action)),
    run(frames, each) {
      for (let frame = 0; frame < frames; frame++) {
        motor.tick(SIMULATION_STEP)
        playerUpdate(context, SIMULATION_STEP)
        pressed.clear()
        each?.(frame)
      }
    },
  }
}
