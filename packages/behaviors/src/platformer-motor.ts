import {
  Component,
  nearSolids,
  resolveSolidAxis,
  slopeRise,
  snapToSolidGround,
  solidsUnderfoot,
  THREE,
  walkSolidSlopes,
  type CameraVelocity,
  type CameraVelocityProvider,
  type CollisionBody,
  type CollisionBounds,
  type CollisionPoint,
  type ComponentSpace,
  type Solid,
  type SolidBodyOptions,
  type SolidRiderProvider,
} from '@waica/engine'
import { pointedUnderside, settleFooting, type FootingMove } from './platformer-footing.js'

/** One step's collision moves: the motor's body and the Solids within its reach, read once. */
type StepMove = SolidBodyOptions & { solids: readonly Solid[] }

/** Past what a step's moves add up to: more than the 1/32 a walker probes ahead of itself, and any rounding. */
const REACH_MARGIN = 1 / 16

/**
 * Passive platformer motor: tuning params, physical state and movement
 * methods for state code to call. It has no onUpdate of its own — the
 * StateMachine is the only owner of the frame; this is the toolbox the
 * active state moves the body with. The out-of-the-box game feel a
 * beginner doesn't know they need lives here: coyote time, jump
 * buffering, jump cut (releasing jumps shorter) and squash & stretch.
 * Per-axis collision against the scene's Solids — deterministic genre
 * movement (Celeste-style), not "realistic" physics. It walks up and down
 * slopes no steeper than maxSlope, sticking to the ground on the way down,
 * lands on one-way Solids from above and drops through them on request
 * (ADR 0036). Its hitbox is a box, but on a slope it stands on a pointed
 * underside, its center on the surface, and it slides down a surface
 * steeper than maxSlope (ADR 0059). A moving Solid carries it while it
 * stands on it and pushes it out of its way (ADR 0042).
 */
export class PlatformerMotor extends Component implements CameraVelocityProvider, SolidRiderProvider {
  static override componentName = 'PlatformerMotor'
  static override space: ComponentSpace = '2d'
  static override displayName = 'Motor'
  static override params = {
    moveSpeed: { label: 'Speed', min: 1, max: 30, step: 0.5 },
    acceleration: { label: 'Acceleration', min: 5, max: 200, step: 5 },
    deceleration: { label: 'Deceleration', min: 5, max: 200, step: 5 },
    jumpVelocity: { label: 'Jump impulse', min: 2, max: 40, step: 0.5 },
    gravity: { label: 'Gravity', min: 5, max: 120, step: 1 },
    maxFallSpeed: { label: 'Max fall speed', min: 5, max: 60, step: 1 },
    coyoteTime: { label: 'Coyote time (s)', min: 0, max: 0.4, step: 0.01 },
    jumpBuffer: { label: 'Jump buffer (s)', min: 0, max: 0.4, step: 0.01 },
    jumpCutStrength: { label: 'Jump cut', min: 1, max: 6, step: 0.1 },
    runThreshold: { label: 'Run threshold', min: 0, max: 5, step: 0.1 },
    maxSlope: { label: 'Max slope (degrees)', min: 0, max: 89, step: 1 },
    squashStretch: { label: 'Squash & stretch' },
  }
  static override transient = [
    'vx',
    'vy',
    'grounded',
    'facing',
    'coyoteTimer',
    'bufferTimer',
    'squashX',
    'squashY',
    'dropping',
    'pointedFeet',
    'pointedPoints',
  ]

  moveSpeed = 9
  acceleration = 60
  deceleration = 80
  jumpVelocity = 14
  gravity = 42
  maxFallSpeed = 22
  coyoteTime = 0.1
  jumpBuffer = 0.12
  /** >1 applies extra gravity while rising without holding jump. */
  jumpCutStrength = 2.5
  /** |vx| above this reads as running (the idle ↔ run edge). */
  runThreshold = 0.5
  /** The steepest slope it walks up and down, in degrees; a steeper one stops it like a wall. 0 walks no slope. */
  maxSlope = 45
  squashStretch = true
  /** The character's AABB hitbox. */
  hitboxWidth = 0.9
  hitboxHeight = 0.95

  vx = 0
  vy = 0
  grounded = false
  /** 1 facing right, -1 facing left. */
  facing = 1

  private coyoteTimer = 0
  private bufferTimer = 0
  private squashX = 1
  private squashY = 1
  /** The one-way Solids it is dropping through, ignored until it lands again. */
  private dropping = new Set<Solid>()
  /** Whether its hitbox stands on its pointed underside, as it does on a slope (ADR 0059). */
  private pointedFeet = false
  /** The pointed underside's points, kept while the hitbox and maxSlope stay the same. */
  private pointedPoints: { key: string; points: CollisionPoint[] } | null = null

  /** The scene camera reads follow velocity through this explicit seam. */
  getCameraVelocity(): CameraVelocity {
    return { vx: this.vx, vy: this.vy }
  }

  /** Moving Solids carry and push its hitbox, but not the one-way platforms it drops through (ADR 0042). */
  getSolidRider(): SolidBodyOptions {
    return this.solidMove()
  }

  /**
   * Per-frame bookkeeping: forgiveness timers, squash decay and the
   * facing flip. The logic set's '*' hook runs it in every state, so
   * coyote and buffer survive state transitions.
   */
  tick(dt: number): void {
    this.coyoteTimer = this.grounded ? this.coyoteTime : this.coyoteTimer - dt
    this.bufferTimer = this.game.input.justPressed('jump')
      ? this.jumpBuffer
      : this.bufferTimer - dt
    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 12, dt)
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 12, dt)
    this.entity.scale.set(this.facing * this.squashX, this.squashY, 1)
  }

  /** Accelerates toward dir (-1..1) * moveSpeed, flipping facing. */
  runTowards(dir: number, dt: number): void {
    const target = dir * this.moveSpeed
    const rate = dir !== 0 ? this.acceleration : this.deceleration
    this.vx = THREE.MathUtils.damp(this.vx, target, rate / this.moveSpeed, dt)
    if (dir !== 0) this.facing = dir < 0 ? -1 : 1
  }

  /** A buffered jump press within coyote time — the frame to call jump(). */
  wantsJump(): boolean {
    return this.bufferTimer > 0 && this.coyoteTimer > 0
  }

  jump(): void {
    this.vy = this.jumpVelocity
    this.coyoteTimer = 0
    this.bufferTimer = 0
    // The press that launched this jump is spent: a "key press jump"
    // transition needs a NEW press, not the one already used here.
    this.game.input.consume('jump')
    this.applySquash(0.8, 1.25)
  }

  /**
   * Drops through the one-way Solids it stands on, spending the jump press
   * the way jump() does (down + jump in the player role). Nothing happens,
   * and it returns false, when it is not on the ground or any of the ground
   * under its feet is not one-way.
   */
  dropThrough(): boolean {
    if (!this.grounded) return false
    const ground = solidsUnderfoot({ entity: this.entity, body: () => this.collisionBody() })
    if (ground.length === 0 || ground.some((solid) => !solid.oneWay)) return false
    for (const solid of ground) this.dropping.add(solid)
    this.grounded = false
    this.coyoteTimer = 0
    this.bufferTimer = 0
    this.game.input.consume('jump')
    return true
  }

  /** Gravity with jump cut: rising without holding jump falls sooner. */
  applyGravity(dt: number): void {
    const cut = this.vy > 0 && !this.game.input.held('jump') ? this.jumpCutStrength : 1
    this.vy = Math.max(this.vy - this.gravity * cut * dt, -this.maxFallSpeed)
  }

  /**
   * Integrates velocity and resolves collisions against Solids: x first,
   * walking up slopes while on the ground, then y, then, while it walks on
   * the ground, a snap down onto a slope or step within the rise of this
   * move, so walking down a slope never leaves the ground.
   */
  step(dt: number): void {
    const pos = this.entity.position
    const wasAirborne = !this.grounded
    const walking = this.grounded && this.vy <= 0
    const run = this.vx * dt
    const move: StepMove = { ...this.solidMove(), solids: nearSolids(this.entity, this.reach(run, this.vy * dt)) }
    const previousX = pos.x
    pos.x += run
    if (walkSolidSlopes({ ...move, previous: previousX, maxSlope: this.maxSlope, grounded: walking })) {
      this.vx = 0
    }
    this.grounded = false
    const fall = this.vy
    const previousY = pos.y
    pos.y += this.vy * dt
    const ground: Solid[] = []
    this.resolveVertical(move, previousY, ground)
    if (walking && !this.grounded) this.snapToGround(move, run, ground)
    this.settleFeet(move, ground, fall)
    this.forgetPassedDrops()
    if (wasAirborne && this.grounded) this.applySquash(1.25, 0.8)
  }

  halt(): void {
    this.vx = 0
    this.vy = 0
    this.dropping.clear()
  }

  private applySquash(x: number, y: number): void {
    if (!this.squashStretch) return
    this.squashX = x
    this.squashY = y
  }

  /**
   * Everywhere a step that runs `run` and falls `fall` can put its hitbox, or
   * look with it. Up: its climb, a second rise onto a one-way Solid, and a
   * jump. Down: its fall, the snap that follows a walk, and the drop onto its
   * pointed underside.
   */
  private reach(run: number, fall: number): CollisionBounds {
    const { x, y } = this.entity.position
    const rise = slopeRise(run, this.maxSlope)
    const drop = slopeRise(this.hitboxWidth / 2, this.maxSlope)
    const sideways = Math.abs(this.hitboxWidth) / 2 + Math.abs(run) + REACH_MARGIN
    const upright = Math.abs(this.hitboxHeight) / 2 + Math.abs(fall) + REACH_MARGIN
    return { left: x - sideways, right: x + sideways, top: y + upright + 2 * rise, bottom: y - upright - rise - drop }
  }

  /** The body every collision move of this motor moves, with the platforms it drops through. */
  private solidMove(): SolidBodyOptions {
    return { entity: this.entity, body: () => this.collisionBody(), passThrough: this.dropping }
  }

  /** Sticks to ground within the rise of this move's run: walking down a slope or a small step. */
  private snapToGround(move: StepMove, run: number, ground: Solid[]): void {
    const distance = slopeRise(run, this.maxSlope)
    if (!snapToSolidGround({ ...move, distance, onContact: (solid) => ground.push(solid) })) return
    this.vy = 0
    this.grounded = true
  }

  /**
   * Turns the hitbox's underside pointed on a slope and back into a box off
   * it, and slides down a surface steeper than maxSlope (ADR 0059). `fall`
   * is the vertical speed the step started with.
   */
  private settleFeet(move: StepMove, ground: readonly Solid[], fall: number): void {
    const footing: FootingMove = {
      entity: this.entity,
      solids: move.solids,
      passThrough: this.dropping,
      maxSlope: this.maxSlope,
      width: this.hitboxWidth,
      box: () => this.boxBody(),
      pointed: () => this.pointedBody(),
    }
    const settled = settleFooting(footing, this.pointedFeet, this.grounded ? ground : null)
    this.pointedFeet = settled.pointed
    if (settled.slide !== null) this.slideDown(settled.slide, fall)
  }

  /**
   * Slides down a surface steeper than maxSlope instead of standing on it:
   * not grounded, its velocity turned along the surface (gravity keeps
   * adding to it), never faster than maxFallSpeed.
   */
  private slideDown(slope: number, fall: number): void {
    const downhill = slope > 0 ? -1 : 1
    const cos = 1 / Math.hypot(1, slope)
    const sin = Math.abs(slope) * cos
    const along = Math.min(Math.max(downhill * this.vx * cos - fall * sin, 0), this.maxFallSpeed)
    this.vx = downhill * along * cos
    this.vy = -along * sin
    this.grounded = false
  }

  /**
   * A dropped-through platform is forgotten once the feet are below its
   * bottom, where no fall can land on it again, or back above its top, so a
   * bounce lands on it again; every one is forgotten once it lands. Between
   * the two it stays ignored: the surface of a one-way slope lies below the
   * slope's top, and walking down it outruns the start of the fall.
   */
  private forgetPassedDrops(): void {
    if (this.grounded) {
      this.dropping.clear()
      return
    }
    const feet = this.entity.position.y - this.hitboxHeight / 2
    for (const solid of this.dropping) {
      if (feet < solid.bottom || feet >= solid.top) this.dropping.delete(solid)
    }
  }

  private resolveVertical(move: StepMove, previous: number, ground: Solid[]): void {
    if (!resolveSolidAxis({ ...move, axis: 'y', previous, onContact: (solid) => ground.push(solid) })) return
    if (this.vy <= 0) this.grounded = true
    this.vy = 0
  }

  private collisionBody(): CollisionBody {
    return this.pointedFeet ? this.pointedBody() : this.boxBody()
  }

  private boxBody(): CollisionBody {
    return {
      x: this.entity.position.x,
      y: this.entity.position.y,
      width: this.hitboxWidth,
      height: this.hitboxHeight,
      shape: 'rectangle',
    }
  }

  /** The hitbox with its pointed underside, the one it stands on a slope with. */
  private pointedBody(): CollisionBody {
    const key = `${this.hitboxWidth}:${this.hitboxHeight}:${this.maxSlope}`
    if (this.pointedPoints?.key !== key) {
      this.pointedPoints = { key, points: pointedUnderside(this.hitboxWidth, this.hitboxHeight, this.maxSlope) }
    }
    return { ...this.boxBody(), shape: 'polygon', points: this.pointedPoints.points }
  }
}
