/** A place on the plane, as far as a motion reads it. */
interface PlanePoint {
  readonly x: number
  readonly y: number
}

/**
 * How far something moved in x and y during the last Simulation Step (ADR
 * 0014), measured only in a Game with `GameOptions.interpolate`: what a frame
 * drawn between the last two steps takes back from where it stands. A move
 * made outside a step is not measured, so it is drawn where it was put.
 */
export class StepMotion {
  x = 0
  y = 0
  /**
   * Whether it went elsewhere at once, instead of moving there, since the
   * scene camera last stepped: a camera that follows it goes along. Something
   * new counts as such.
   */
  teleported = true
  private startX = 0
  private startY = 0
  /** Nothing is measured until a step ends: what a cut leaves, and how everything starts. */
  private isCut = true

  /** Forgets the move until a Simulation Step ends: the one running, or the next one between frames. */
  cut(): void {
    this.x = 0
    this.y = 0
    this.isCut = true
  }

  /** A cut that the camera following it makes too. */
  teleport(): void {
    this.cut()
    this.teleported = true
  }

  begin(at: PlanePoint): void {
    this.startX = at.x
    this.startY = at.y
  }

  end(at: PlanePoint): void {
    this.x = this.isCut ? 0 : at.x - this.startX
    this.y = this.isCut ? 0 : at.y - this.startY
    this.isCut = false
  }
}
