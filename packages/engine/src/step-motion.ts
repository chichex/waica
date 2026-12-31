import * as THREE from 'three/webgpu'

/**
 * How far something moved during the last Simulation Step (ADR 0014),
 * measured only in a Game with `GameOptions.interpolate`: what a frame drawn
 * between the last two steps takes back from where it stands. A 2D scene
 * measures x and y; a 3D one gives the rotation too, and measures z and the
 * turn with it (ADR 0071). A move made outside a step is not measured, so it
 * is drawn where it was put.
 */
export class StepMotion {
  x = 0
  y = 0
  z = 0
  /** From how it is turned at the end of the step to how it was at the start; read only while `hasTurned`. */
  readonly turnBack = new THREE.Quaternion()
  hasTurned = false
  /**
   * Whether it went elsewhere at once, instead of moving there, since the
   * scene camera last stepped: a camera that follows it goes along. Something
   * new counts as such.
   */
  teleported = true
  private readonly start = new THREE.Vector3()
  private readonly startTurn = new THREE.Quaternion()
  private wasCut = true

  /** Nothing is measured until a step ends: what a cut leaves, and how everything starts. */
  get isCut(): boolean {
    return this.wasCut
  }

  /** Whether a frame between the two steps draws it exactly where it stands. */
  get isStill(): boolean {
    return this.x === 0 && this.y === 0 && this.z === 0 && !this.hasTurned
  }

  /** Forgets the move until a Simulation Step ends: the one running, or the next one between frames. */
  cut(): void {
    this.x = 0
    this.y = 0
    this.z = 0
    this.hasTurned = false
    this.wasCut = true
  }

  /** A cut that the camera following it makes too. */
  teleport(): void {
    this.cut()
    this.teleported = true
  }

  /** The step starts with it here; `turned` only in a 3D scene. */
  begin(at: THREE.Vector3, turned?: THREE.Quaternion): void {
    this.start.copy(at)
    if (turned) this.startTurn.copy(turned)
  }

  /** The step left it here; `turned` as `begin` had it. */
  end(at: THREE.Vector3, turned?: THREE.Quaternion): void {
    this.x = this.isCut ? 0 : at.x - this.start.x
    this.y = this.isCut ? 0 : at.y - this.start.y
    this.z = this.isCut || !turned ? 0 : at.z - this.start.z
    this.hasTurned = !this.isCut && turned !== undefined && !turned.equals(this.startTurn)
    if (turned && this.hasTurned) this.turnBack.copy(turned).invert().multiply(this.startTurn)
    this.wasCut = false
  }
}

/** What a frame can draw behind where it stands: a node, a camera, or a child's place in its parent's frame, which has no angles. */
interface Movable {
  readonly position: THREE.Vector3
  readonly quaternion: THREE.Quaternion
  readonly rotation?: THREE.Euler
}

const partOfTurn = new THREE.Quaternion()

/** Also tells 0 from -0, which an angle read back from the rotation does not take for the same. */
function hasSameNumbers(a: THREE.Quaternion, b: THREE.Quaternion): boolean {
  return Object.is(a.x, b.x) && Object.is(a.y, b.y) && Object.is(a.z, b.z) && Object.is(a.w, b.w)
}

/** Turns it `back` of the way to `turnBack`, the short way, and returns how to undo it. */
function turnBehind({ quaternion, rotation }: Movable, turnBack: THREE.Quaternion, back: number): () => void {
  const turned = quaternion.clone()
  const angles = rotation?.clone()
  quaternion.multiply(partOfTurn.identity().slerp(turnBack, back))
  return () => {
    // three keeps the angles and the quaternion in step: writing one computes the other again, maybe a hair off. The
    // angles go first. If they do not give the quaternion that was there, that one was the source, and gives them.
    if (rotation && angles) rotation.copy(angles)
    if (!hasSameNumbers(quaternion, turned)) quaternion.copy(turned)
  }
}

/**
 * Moves and turns it `back` of a 3D scene's `motion` behind where it stands, and returns how to put it back: with the
 * very numbers it had, so nothing the game reads later tells that a frame was drawn in between.
 */
export function moveBehind(movable: Movable, motion: StepMotion, back: number): () => void {
  const { position } = movable
  const { x, y, z } = position
  const turnAgain = motion.hasTurned ? turnBehind(movable, motion.turnBack, back) : null
  position.set(x - motion.x * back, y - motion.y * back, z - motion.z * back)
  return () => {
    position.set(x, y, z)
    turnAgain?.()
  }
}
