import { RigidBody, SIMULATION_STEP, type Entity, type Point3d, type RouteSearch } from '@waica/engine'
import type { PlanarVelocity } from './knockback-3d.js'
import type { GridPoint } from './navigation-grid.js'
import { buildNavigationGrid3d, feetOf, navigationAgentOf, type NavigationAgent3d, type NavigationOptions3d } from './navigation-grid-3d.js'
import { maneuverLimits, type ManeuverContext3d, type ManeuverLimits3d } from './navigation-maneuvers-3d.js'
import { RouteManeuver3d, type ManeuverMotion } from './route-maneuver-3d.js'
import { distance, planRoute3d, STRAIGHT, type Foothold, type RoutePlan, type RoutePoint } from './route-plan-3d.js'

export { lineIsClear, planRoute3d, type Foothold, type RoutePlan } from './route-plan-3d.js'

/** Simulation Steps between two plans of a Route that reaches its goal: a quarter second. */
const REPLAN_STEPS = 15
/** How far the goal may move from where the last plan took it before the Route plans again at once. */
const REPLAN_DRIFT = 1
/** Within this of a waypoint, the Route turns toward the next one. */
const WAYPOINT_REACHED = 0.3
/** Within this of its goal, a Route walking straight at it has arrived (the 3D Chaser's old dead band); within half a stride, for a mover whose stride is longer. */
export const ROUTE_ARRIVAL = 0.1

interface RouteGoal {
  to: Foothold
  arrival: number
  railEnd?: boolean
}

type RouteMove = number | (NavigationOptions3d & { stride?: number; speed?: number; railEnd?: boolean })

/** One update's direction and intent, separate from the search the physics phase may run. */
export interface RouteFollow {
  way: PlanarVelocity | null
  pending: boolean
  arrived: boolean
  prepare: (level: object) => RouteSearch | undefined
  canWalk: () => boolean
  /** @internal A precise approach or committed flight, applied only by the selected mover intent. */
  maneuver?: ManeuverMotion
  /** @internal Spend this turn rebuilding from the pose reached after a lean. */
  replanAfterLean?: () => void
  /** @internal Wait for the actual support rather than picking a different endpoint in the air. */
  waitingForGround?: boolean
}

/** A 3D Route's waypoints, waiting age, and Simulation Step cadence (ADR 0038). */
export class Route3d {
  private plan: RoutePlan | null = null
  private plannedFor: Foothold | null = null
  private plannedAt = -Infinity
  private failedLevel: object | null = null
  private waitingSince: number | undefined
  private lastStep = -Infinity
  private floorBand = WAYPOINT_REACHED
  private multiFloor = false
  private limits: ManeuverLimits3d | undefined
  private speed = 0
  private traversal: RouteManeuver3d | undefined
  private railTarget: Foothold | undefined
  private lastSupport: number | undefined
  private wasAirborne = false
  private leaned = false

  /** Discards the old walk and its turn, but remembers an unreachable goal's retry delay. */
  reset(): void {
    this.plan = null
    this.railTarget = undefined
    this.waitingSince = undefined
    this.leaned = false
    if (this.failedLevel === null) this.plannedFor = null
  }

  /** Immediately plans if due. With maneuver limits, applies take-off and returns input scaled for `move.speed`. */
  next(entity: Entity, goal: Point3d, move: RouteMove = 0): PlanarVelocity | null {
    const follow = this.follow(entity, goal, move)
    const world = entity.game.physics.world
    if (world) follow.prepare(world.navigationLevel())?.run()
    const aim = routeGoal(goal, move)
    const maneuver = follow.waitingForGround ? follow.maneuver : this.approach(entity, aim)
    if (!maneuver) return follow.waitingForGround ? follow.way : this.direction(entity, aim)
    if (!(this.speed > 0) || maneuver.launch?.() === false) return null
    return { x: maneuver.velocity.x / this.speed, z: maneuver.velocity.z / this.speed }
  }

  /** Follow the last plan this update; present `prepare` to the scheduler for any new search. */
  follow(entity: Entity, goal: Point3d, move: RouteMove = 0): RouteFollow {
    this.setMove(move)
    const step = Math.round(entity.game.time.now / SIMULATION_STEP)
    const interrupted = step - this.lastStep > 1
    this.resume(entity, interrupted)
    this.lastStep = step
    const aim = routeGoal(goal, move)
    return this.inAir(entity, aim, { step, interrupted }) ?? this.walk(entity, aim, step)
  }

  private resume(entity: Entity, interrupted: boolean): void {
    const support = this.limits ? entity.game.physics.world?.navigationSupportOf(entity) : undefined
    if (interrupted) {
      // A skipped update can hide the entire fall (for example, during Patrol's hurt state).
      if (support !== this.lastSupport) this.invalidate()
      else this.reset()
    }
    this.lastSupport = support
  }

  private inAir(entity: Entity, aim: RouteGoal, frame: { step: number; interrupted: boolean }): RouteFollow | undefined {
    const traversal = this.traversal
    if (traversal?.committed) {
      const flight = traversal.update(entity, groundPoint(entity), frame)
      if (flight === 'flying') return waitingForGround({ maneuver: traversal.ongoing(frame.step) })
      if (flight === 'missed') this.invalidate()
      if (flight === 'landed') this.continueAfterLanding(frame.step)
    }
    if (this.needsGround(entity)) {
      this.wasAirborne = true
      return waitingForGround({ way: this.direction(entity, aim, true) })
    }
    if (this.wasAirborne) this.invalidate()
    this.wasAirborne = false
    return undefined
  }

  private continueAfterLanding(step: number): void {
    if (this.plan?.kind !== 'waypoints') return
    this.plan.waypoints.shift()
    this.plannedAt = step
  }

  private needsGround(entity: Entity): boolean {
    return this.limits !== undefined && entity.get(RigidBody)?.grounded !== true
  }

  private walk(entity: Entity, aim: RouteGoal, step: number): RouteFollow {
    const routes = entity.game.physics.routes
    const agent = navigationAgentOf(entity)
    if (this.multiFloor) this.floorBand = Math.min(WAYPOINT_REACHED, agent ? agent.height / 2 : Infinity)
    const maneuver = this.approach(entity, aim)
    const way = maneuver ? null : this.direction(entity, aim)
    return {
      way,
      maneuver,
      pending: agent !== null && this.due(aim.to, routes.level, routes.retrySteps),
      arrived: !this.leaned && !maneuver && way === null && this.atGoal(entity, aim),
      prepare: (level) => agent ? this.prepare(entity, aim, { agent, level, step }) : undefined,
      replanAfterLean: () => this.replanAfterLean(),
      canWalk: () => !!this.approach(entity, aim) || this.direction(entity, aim) !== null,
    }
  }

  private prepare(entity: Entity, aim: RouteGoal, { agent, level, step }: { agent: NavigationAgent3d; level: object; step: number }): RouteSearch | undefined {
    if (!this.due(aim.to, level, entity.game.physics.routes.retrySteps)) return undefined
    return { since: this.waitingSince ??= step, run: () => { this.replan(entity, aim, { agent, level }); return undefined } }
  }

  private approach(entity: Entity, { to }: RouteGoal): ManeuverMotion | undefined {
    if (!this.limits || this.plan?.kind !== 'waypoints' || this.changedFloor(to)) return undefined
    const at = this.at(entity)
    const action = nextWaypoint(at, this.plan.waypoints, this.floorBand)?.maneuver
    if (!action) return undefined
    this.traversal ??= new RouteManeuver3d()
    return this.traversal.approach({ entity, at, action }, { step: this.lastStep, speed: this.speed, invalidate: () => this.invalidate() })
  }

  private invalidate(): void {
    this.failedLevel = null
    this.reset()
  }

  private replanAfterLean(): void {
    this.plan = null
    this.plannedFor = null
    this.failedLevel = null
    this.railTarget = undefined
    this.leaned = true
  }

  private setMove(move: RouteMove): void {
    const options = typeof move === 'object' ? move : undefined
    const multiFloor = options?.multiFloor === true
    const limits = maneuverLimits(options)
    const speed = limits ? options?.speed ?? 3 : 0
    if (multiFloor !== this.multiFloor || speed !== this.speed || !sameLimits(limits, this.limits)) this.invalidate()
    this.multiFloor = multiFloor
    this.limits = limits
    this.speed = speed
  }

  private atGoal(entity: Entity, { to, arrival }: RouteGoal): boolean {
    if (this.plan?.kind === 'waypoints') return false
    const vertical = this.multiFloor ? this.floorBand : Infinity
    return hasReached(this.at(entity), this.railTarget ?? to, { planar: arrival, vertical })
  }

  private direction(entity: Entity, { to, arrival }: RouteGoal, airborne = false): PlanarVelocity | null {
    const at = this.at(entity)
    if (!this.plan) return this.unplannedDirection(at, { to, arrival }, airborne)
    if (this.changedFloor(to)) return null
    if (this.plan.kind === 'waypoints') {
      const waypoint = nextWaypoint(at, this.plan.waypoints, this.floorBand)
      if (waypoint) return waypoint.maneuver && !airborne ? null : toward(at, waypoint, 0)
      if (!this.plan.reaches) return null
      this.plan = STRAIGHT
    }
    return toward(at, this.verifiedGoal(to), arrival)
  }

  private unplannedDirection(at: Foothold, { to, arrival }: RouteGoal, airborne: boolean): PlanarVelocity | null {
    if (this.leaned || (this.limits && !airborne) || this.failedFor(to)) return null
    return toward(at, to, arrival)
  }

  private verifiedGoal(to: Foothold): Foothold {
    return this.limits ? this.railTarget ?? this.plannedFor ?? to : to
  }

  /** Read the Collider only when floors are told apart. */
  private at(entity: Entity): Foothold {
    if (this.multiFloor) return groundPoint(entity)
    const { x, y, z } = entity.position
    return { x, y: z, feet: y }
  }

  private changedFloor(to: Foothold): boolean {
    return this.multiFloor && this.plannedFor !== null && Math.abs(this.plannedFor.feet - to.feet) > this.floorBand
  }

  private failedFor(to: Foothold): boolean {
    return this.failedLevel !== null && this.plannedFor !== null && distance(this.plannedFor, to) <= REPLAN_DRIFT && !this.changedFloor(to)
  }

  private due(to: Foothold, level: object, retrySteps: number): boolean {
    if (this.traversal?.committed) return false
    if (!this.plannedFor || this.changedFloor(to) || distance(this.plannedFor, to) > REPLAN_DRIFT) return true
    const elapsed = this.lastStep - this.plannedAt
    return this.failedLevel === null ? elapsed >= REPLAN_STEPS : elapsed >= retrySteps || this.failedLevel !== level
  }

  private replan(entity: Entity, { to, railEnd }: RouteGoal, { agent, level }: { agent: NavigationAgent3d; level: object }): void {
    const { x, y, z } = entity.position
    const feet = y + agent.feet
    const ends = { from: { x, y: feet, z }, to: { x: to.x, y: to.feet, z: to.y }, multiFloor: this.multiFloor }
    const maneuver: ManeuverContext3d | undefined = this.limits && { entity, limits: this.limits, speed: this.speed }
    const grid = buildNavigationGrid3d(entity.game, maneuver ? { ...ends, maneuver } : ends, agent)
    this.railTarget = railEnd && maneuver && grid.layers ? { ...to, feet: grid.layers.railFeet(to) } : undefined
    this.plan = planRoute3d(grid, { x, y: z, feet }, this.railTarget ?? to)
    this.plannedFor = to
    this.plannedAt = this.lastStep
    this.waitingSince = undefined
    this.leaned = false
    this.failedLevel = this.plan.kind === 'waypoints' && !this.plan.reaches ? level : null
  }
}

function sameLimits(a: ManeuverLimits3d | undefined, b: ManeuverLimits3d | undefined): boolean {
  return a?.dropHeight === b?.dropHeight && a?.jumpHeight === b?.jumpHeight && a?.jumpDistance === b?.jumpDistance
}

function waitingForGround({ way = null, maneuver }: { way?: PlanarVelocity | null; maneuver?: ManeuverMotion }): RouteFollow {
  return { way, maneuver, waitingForGround: true, pending: false, arrived: false, prepare: () => undefined, canWalk: () => false }
}

function groundPoint(entity: Entity): Foothold {
  const { x, y, z } = feetOf(entity)
  return { x, y: z, feet: y }
}

function hasReached(at: Foothold, point: RoutePoint, { planar, vertical }: { planar: number; vertical: number }): boolean {
  return distance(at, point) <= planar && (point.feet === undefined || Math.abs(at.feet - point.feet) <= vertical)
}

function nextWaypoint(at: Foothold, waypoints: RoutePoint[], vertical: number): RoutePoint | undefined {
  const reached = (point: RoutePoint): boolean => !point.maneuver && hasReached(at, point, { planar: point.feet === undefined ? WAYPOINT_REACHED : WAYPOINT_REACHED / 2, vertical })
  while (waypoints.length > 1 && reached(waypoints[0] ?? at)) waypoints.shift()
  const next = waypoints[0]
  return next && !reached(next) ? next : undefined
}

function routeGoal(goal: Point3d, move: RouteMove): RouteGoal {
  const stride = typeof move === 'number' ? move : move.stride ?? 0
  return { to: { x: goal.x, y: goal.z, feet: goal.y }, arrival: Math.max(ROUTE_ARRIVAL, stride / 2), railEnd: typeof move === 'object' && move.railEnd }
}

function toward(at: GridPoint, to: GridPoint, arrival: number): PlanarVelocity | null {
  const away = distance(at, to)
  return away <= arrival ? null : { x: (to.x - at.x) / away, z: (to.y - at.y) / away }
}
