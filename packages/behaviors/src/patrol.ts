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
import { drive3d, driveRoute3d } from './mover-3d.js'
import { feetOf } from './navigation-grid-3d.js'
import { MANEUVER_PARAMS } from './navigation-maneuvers-3d.js'
import { Route3d, type RouteFollow } from './route-3d.js'

export type PatrolAxis = 'horizontal' | 'vertical'

/** Seconds a hit stops the rail. */
const HURT_SECONDS = 0.25
/** Seconds the death pose stays on screen before the entity goes away. */
const DEATH_SECONDS = 0.5
/** Below this fraction of its speed, a 3D Patrol that asked to walk went nowhere: something blocks its rail. */
const BLOCKED_RATIO = 0.1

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
    multiFloor: { label: 'Multi-floor navigation (3D)' },
    avoidMovers: { label: 'Avoid movers (3D)' },
    ...MANEUVER_PARAMS,
  }
  static override transient = ['originX', 'originY', 'originZ', 'dir', 'asked', 'east', 'west']

  axis: PatrolAxis = 'horizontal'
  distance = 3
  speed = 2
  multiFloor = false
  avoidMovers = false
  dropHeight?: number
  jumpHeight?: number
  jumpDistance?: number

  // Both origins are captured so a live axis switch keeps a valid rail.
  private originX = 0
  private originY = 0
  private originZ = 0
  private dir = 1
  /** The way the last 3D step asked the body to walk; null before any, when it stood, or when a knockback drove it instead. */
  private asked: PlanarVelocity | null = null
  /** Each end remembers its own attempts, even while the other is being followed. */
  private readonly east = new Route3d()
  private readonly west = new Route3d()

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

  private step3d(dt: number): void {
    const follow = this.wayAlongRail(this.speed * dt)
    const { way, pending, maneuver } = follow
    // A provisional walk or a short alignment step is not evidence of a blockage.
    this.asked = !pending && !maneuver && way && !knockbackVelocity(this.entity) ? way : null
    if (driveRoute3d(this.entity, follow, { speed: this.speed, dt, avoidMovers: this.avoidMovers === true })) this.asked = null
  }

  private wayAlongRail(stride: number): RouteFollow {
    if (this.blocked()) this.turnAround()
    const { dir } = this
    const forward = this.followEnd(dir, stride)
    if (forward.waitingForGround) return forward
    if (forward.way || forward.maneuver || (forward.pending && !forward.arrived)) {
      this.queue(forward, () => this.followEnd(-dir, stride))
      return forward
    }
    const back = this.followEnd(-dir, stride)
    if (!back.way && !back.pending && !back.maneuver) {
      this.queue(forward, () => back)
      return forward
    }
    this.turnAround()
    this.queue(back, () => forward)
    return back
  }

  /** A first search that finds nowhere to go can spend a separate turn on the other end. */
  private queue(primary: RouteFollow, other: () => RouteFollow): void {
    this.game.physics.routes.request(this.entity, (level) => {
      const search = primary.prepare(level)
      const tryOther = () => primary.canWalk() ? undefined : other().prepare(level)
      if (!search) return tryOther()
      return { since: search.since, run: () => { search.run(); return tryOther() } }
    })
  }

  private routeAt(dir: number): Route3d {
    return dir > 0 ? this.east : this.west
  }

  private followEnd(dir: number, stride: number): RouteFollow {
    const { speed, multiFloor, dropHeight, jumpHeight, jumpDistance } = this
    const move = multiFloor ? { stride, speed, multiFloor, dropHeight, jumpHeight, jumpDistance, railEnd: true } : stride
    return this.routeAt(dir).follow(this.entity, this.railEnd(dir), move)
  }

  /** A rail end's XZ and reference height. Maneuver plans resolve its floor at this point. */
  private railEnd(dir: number): { x: number; y: number; z: number } {
    const reach = dir * this.distance
    const vertical = this.axis === 'vertical'
    const feet = this.originY + feetOf(this.entity).y - this.entity.position.y
    return { x: this.originX + (vertical ? 0 : reach), y: feet, z: this.originZ + (vertical ? reach : 0) }
  }

  private turnAround(): void {
    this.routeAt(this.dir).reset()
    this.dir = -this.dir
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
