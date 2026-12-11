import {
  Component,
  installedDirectionalAnimation,
  projectIsometric,
  RigidBody,
  SIMULATION_TIME_EPSILON,
  type AnimationFacingProvider,
  type RoleDefinition,
  type RoleGraph,
} from '@waica/engine'
import { facingForInput } from './facing.js'
import { knockbackVelocity, type PlanarVelocity } from './knockback-3d.js'
import { drive3d } from './mover-3d.js'
import { feetOf } from './navigation-grid-3d.js'
import { Route3d } from './route-3d.js'

export type PatrolAxis = 'horizontal' | 'vertical'

/** Seconds a hit stops the rail. */
const HURT_SECONDS = 0.25
/** Seconds the death pose stays on screen before the entity goes away. */
const DEATH_SECONDS = 0.5
/** Below this fraction of its speed, a 3D Patrol that asked to walk went nowhere: something blocks its rail. */
const BLOCKED_RATIO = 0.1
/** Simulation Steps a 3D Patrol stands before trying again when neither end of its rail leaves it anywhere to walk. */
const REST_STEPS = 60

/**
 * Rail patrol: back and forth `distance` units from the starting
 * position along one axis — sideways or up and down — turning around
 * at the ends. It reports which way it walks as seen on screen, so a
 * directional contract picks the matching clip; without one, walking
 * sideways flips the sprite by scale instead.
 * In 3D (issue #181), with a kinematic RigidBody, it paces the ground plane
 * through the body's desired velocity: `horizontal` along x, `vertical`
 * along z, turning its yaw toward the walk. It walks to each end along a
 * Route (issue #208): around the fixed level when something stands on the
 * rail, back to the rail when a chase took it away, and only as near as it
 * can get to an end it cannot reach, where it turns around. A body blocking
 * its way short of an end turns it around there.
 * Passive like a motor: no onUpdate of its own — the 'patroller' logic
 * set's walk state calls step(dt), so the StateMachine stays the single
 * owner of the frame.
 */
export class Patrol extends Component implements AnimationFacingProvider {
  static override componentName = 'Patrol'
  // No space marker: it paces in both spaces (issue #181 CA-19).
  static override params = {
    axis: { label: 'Axis', options: ['horizontal', 'vertical'] },
    distance: { label: 'Distance', min: 0.5, max: 20, step: 0.5 },
    speed: { label: 'Speed', min: 0.5, max: 15, step: 0.5 },
  }
  static override transient = ['originX', 'originY', 'originZ', 'dir', 'asked', 'route', 'resting']

  axis: PatrolAxis = 'horizontal'
  distance = 3
  speed = 2

  // Both origins are captured so a live axis switch keeps a valid rail.
  private originX = 0
  private originY = 0
  private originZ = 0
  private dir = 1
  /** The way the last 3D step asked the body to walk; null before any, when it stood, or when a knockback drove it instead. */
  private asked: PlanarVelocity | null = null
  /** How a 3D Patrol walks to its rail's ends (issue #208). */
  private readonly route = new Route3d()
  /** Simulation Steps left to stand before a 3D Patrol with nowhere to walk tries again. */
  private resting = 0

  override onReady(): void {
    this.originX = this.entity.position.x
    this.originY = this.entity.position.y
    this.originZ = this.entity.position.z
  }

  /**
   * The rail direction as rendered: the logical axis it walks along,
   * projected when the scene is isometric — a horizontal rail reads as
   * south-east/north-west there, a vertical one as south-west/north-east.
   */
  getAnimationFacing(): string {
    const vertical = this.axis === 'vertical'
    const lx = vertical ? 0 : this.dir
    const ly = vertical ? this.dir : 0
    const screen = this.game.projection === 'isometric' ? projectIsometric(lx, ly) : { x: lx, y: ly }
    return facingForInput(Math.sign(screen.x), Math.sign(screen.y)) ?? 's'
  }

  /** One patrol step: advance, turn at the rail's ends, flip the sprite; in 3D, through the body. */
  step(dt: number): void {
    if (this.game.space === '3d') {
      this.step3d(dt)
      return
    }
    const pos = this.entity.position
    const vertical = this.axis === 'vertical'
    const key = vertical ? 'y' : 'x'
    const origin = vertical ? this.originY : this.originX
    let next = pos[key] + this.dir * this.speed * dt
    if (next > origin + this.distance) {
      next = origin + this.distance
      this.dir = -1
    } else if (next < origin - this.distance) {
      next = origin - this.distance
      this.dir = 1
    }
    pos[key] = next
    // With a directional contract installed the clip carries the mirroring
    // (flipX); a scale flip on top would undo it.
    if (!vertical && !installedDirectionalAnimation()) this.entity.scale.x = this.dir
  }

  /**
   * 3D pacing (D-2): `horizontal` is x and `vertical` is z, between origin ±
   * distance, along its Route to the end it heads for. Nothing left to walk
   * toward that end (it is there, or as near as it can get) or a blocked step
   * turns it toward the other; when that one leaves it nowhere to walk
   * either, it stands a second before trying again.
   */
  private step3d(dt: number): void {
    let way: PlanarVelocity | null = null
    if (this.resting > 0) this.resting -= 1
    else way = this.wayAlongRail(this.speed * dt)
    this.asked = way && !knockbackVelocity(this.entity) ? way : null
    drive3d(this.entity, { x: (way?.x ?? 0) * this.speed, z: (way?.z ?? 0) * this.speed }, dt)
  }

  /**
   * The unit way its Route walks this step, `stride` long, turning toward the
   * other end when this one leaves it nowhere to walk, and resting when
   * neither does.
   */
  private wayAlongRail(stride: number): PlanarVelocity | null {
    if (this.blocked()) this.turnAround()
    const way = this.route.next(this.entity, this.railEnd(), stride)
    if (way) return way
    this.turnAround()
    const back = this.route.next(this.entity, this.railEnd(), stride)
    if (!back) this.resting = REST_STEPS
    return back
  }

  /** The end of the rail it heads for, at the height its feet started. */
  private railEnd(): { x: number; y: number; z: number } {
    const reach = this.dir * this.distance
    const vertical = this.axis === 'vertical'
    const feet = this.originY + feetOf(this.entity).y - this.entity.position.y
    return { x: this.originX + (vertical ? 0 : reach), y: feet, z: this.originZ + (vertical ? reach : 0) }
  }

  private turnAround(): void {
    this.dir = -this.dir
    this.route.reset()
  }

  /** Did the last step's walk on the ground go (almost) nowhere the way it asked? A wall, a crate or a body in the way. */
  private blocked(): boolean {
    const body = this.entity.get(RigidBody)
    if (!this.asked || !body?.grounded) return false
    const { x, z } = body.linearVelocity
    return x * this.asked.x + z * this.asked.z < BLOCKED_RATIO * this.speed
  }
}

/** The state graph new patrolling characters start with, as prefab data. */
export const PATROLLER_STATE_GRAPH: RoleGraph = {
  initial: 'walk',
  states: {
    walk: {},
    hurt: { transitions: [{ on: `timer:${HURT_SECONDS}`, to: 'walk' }] },
    // The death pose, resolved directionally like every other clip.
    dead: { clip: 'death' },
    // Death first: a lethal hit must never land in hurt. The death edge is
    // also what makes Health hand the death to this graph instead of
    // destroying the entity on the spot.
    '*': {
      transitions: [
        { on: 'signal:death', to: 'dead' },
        { on: 'signal:hurt', to: 'hurt' },
      ],
    },
  },
}

// The walking-critter role. Walks, flinches, dies; give patrolling
// characters more states by registering on top (defineStates('patroller',
// { chasing: {...} })) plus prefab data.
export const PATROLLER_ROLE: RoleDefinition = {
  description:
    'Walks back and forth on its own along a rail — no player input, no ' +
    'gravity. Good for critters and moving hazards. Its states move Patrol.',
  driver: 'Patrol',
  graph: PATROLLER_STATE_GRAPH,
  states: {
    walk: {
      onUpdate({ entity }, dt) {
        entity.get(Patrol)?.step(dt)
      },
    },
    // The rail stops for the flinch: no step. In 3D the body stands still too, so a knockback still pushes it.
    hurt: {
      onUpdate({ entity, game }, dt) {
        if (game.space === '3d') drive3d(entity, { x: 0, z: 0 }, dt)
      },
    },
    // Holds the death pose for a beat (standing still in 3D), then the body goes away for good.
    dead: {
      onUpdate({ entity, fsm, game }, dt) {
        if (game.space === '3d') drive3d(entity, { x: 0, z: 0 }, dt)
        // fsm.elapsed is a sum of SIMULATION_STEP-sized dts, which float
        // error can leave a hair under an exact multiple; the epsilon keeps
        // a bare `>=` from waiting one whole step too long to destroy.
        if (fsm.elapsed + SIMULATION_TIME_EPSILON >= DEATH_SECONDS) entity.destroy()
      },
    },
  },
}
