import { RigidBody, SIMULATION_STEP, type Entity } from '@waica/engine'
import { knockbackVelocity, type PlanarVelocity } from './knockback-3d.js'
import type { Maneuver3d } from './navigation-maneuvers-3d.js'
import type { Foothold } from './route-3d.js'

const ALIGN = 0.002
const LANDING_RADIUS = 0.08
const REST_HEIGHT_BAND = 0.065
const ZERO: PlanarVelocity = { x: 0, z: 0 }

export interface ManeuverMotion { velocity: PlanarVelocity; launch?: () => boolean }
interface Takeoff { entity: Entity; at: Foothold; action: Maneuver3d }
interface ApproachOptions { step: number; speed: number; invalidate: () => void }
interface Traversal {
  action: Maneuver3d
  started: number
  interrupted: boolean
}

/** A committed flight survives clearing the Route's waypoints (for example, during hurt). */
export class RouteManeuver3d {
  private flight: Traversal | undefined

  get committed(): boolean { return this.flight !== undefined }

  update(entity: Entity, at: Foothold, { step, interrupted }: { step: number; interrupted: boolean }): 'none' | 'flying' | 'landed' | 'missed' {
    const flight = this.flight
    if (!flight) return 'none'
    flight.interrupted ||= interrupted || knockbackVelocity(entity) !== null
    if (step === flight.started || !entity.get(RigidBody)?.grounded) return 'flying'
    const support = entity.game.physics.world?.navigationSupportOf(entity)
    const result = groundedResult(flight, at, { support, elapsed: step - flight.started })
    if (result !== 'flying') this.flight = undefined
    return result
  }

  ongoing(step: number): ManeuverMotion {
    const flight = this.flight
    const advance = flight && !flight.interrupted && step - flight.started < flight.action.advanceSteps
    return { velocity: advance ? flight.action.velocity : ZERO }
  }

  approach(takeoff: Takeoff, options: ApproachOptions): ManeuverMotion {
    const { at, action } = takeoff
    const { from } = action
    const distance = separation(at, from)
    if (distance > ALIGN) {
      const speed = Math.min(options.speed, distance / SIMULATION_STEP)
      if (!(speed > 0) || !Number.isFinite(Math.fround(speed))) return { velocity: ZERO }
      return { velocity: { x: (from.x - at.x) * speed / distance, z: (from.y - at.y) * speed / distance } }
    }
    return { velocity: action.velocity, launch: () => this.launch(takeoff, options) }
  }

  private launch(takeoff: Takeoff, { step, invalidate }: ApproachOptions): boolean {
    const { entity, at, action } = takeoff
    if (this.flight || knockbackVelocity(entity)) return false
    const body = entity.get(RigidBody)
    if (!body?.grounded || !supportsTakeoff(takeoff, body) || !onFloor(at, action.from) || (action.kind === 'jump' && !body.jump(action.launchSpeed))) {
      invalidate()
      return false
    }
    this.flight = { action, started: step, interrupted: false }
    return true
  }
}

function supportsTakeoff({ entity, action }: Takeoff, body: RigidBody): boolean {
  const world = entity.game.physics.world
  if (!world || body.snapDistance !== action.snap || -world.gravity[1] * body.gravityScale !== action.gravity) return false
  return world.navigationSupportOf(entity) === action.source && world.fixedNavigationSupport(action.source) && world.fixedNavigationSupport(action.landing)
}

function groundedResult({ action, interrupted }: Traversal, at: Foothold, { support, elapsed }: { support?: number; elapsed: number }): 'flying' | 'landed' | 'missed' {
  if (interrupted) return 'missed'
  const landing = support === action.landing && onFloor(at, action.to)
  if (landing && separation(at, action.to) <= LANDING_RADIUS) return 'landed'
  // A shallow drop may snap directly to the landing without an ungrounded step.
  const leaving = support === action.source && action.kind === 'drop'
  return (landing || leaving) && elapsed < action.advanceSteps ? 'flying' : 'missed'
}

const separation = (a: Foothold, b: Foothold): number => Math.hypot(a.x - b.x, a.y - b.y)
const onFloor = (at: Foothold, point: Foothold): boolean => Math.abs(at.feet - point.feet) <= REST_HEIGHT_BAND
