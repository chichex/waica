import * as THREE from 'three/webgpu'
import { rootInterpolant, type RootFrame } from './animator-root-frame.js'

export interface PlanarTravel {
  x: number
  z: number
}

/** The step's weighted turn, and its travel in entity space or (for legacy upright rigs) joint-parent space. */
export interface RootTravel {
  readonly byFrame: Map<THREE.Bone | 'entity', PlanarTravel>
  turn: number
}

interface Sample extends PlanarTravel {
  readonly yaw: number
}

interface TrackInFrame {
  readonly track: THREE.KeyframeTrack
  readonly frame: RootFrame
}

export interface RootPositionTrack extends TrackInFrame {
  readonly bone: THREE.Bone
}

/** Keeps the sign across the quaternion seam, for a step shorter than half a revolution. */
function signedAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle))
}

function rotated({ x, z }: PlanarTravel, yaw: number): PlanarTravel {
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  return { x: x * cos + z * sin, z: z * cos - x * sin }
}

/** Every whole lap starts in the facing left by the previous one (the sum of a geometric rotation series). */
function repeatedTravel(travel: PlanarTravel, turn: number, laps: number): PlanarTravel {
  const half = turn / 2
  const scale = Math.abs(half) < 1e-12 ? laps : Math.sin(laps * half) / Math.sin(half)
  const { x, z } = rotated(travel, (laps - 1) * half)
  return { x: x * scale, z: z * scale }
}

/** The original tracks of one base clip, sampled at the same times that three poses the rig. */
export class RootTrack {
  private readonly space: THREE.Bone | 'entity'
  private readonly samplePosition: (time: number) => PlanarTravel
  private readonly sampleTurn: (time: number) => number
  private readonly start: Sample
  private readonly end: Sample
  private readonly lap: PlanarTravel
  private readonly lapTurn: number
  private last: { time: number; root: Sample } | undefined

  constructor(readonly duration: number, position: RootPositionTrack | undefined, turn: TrackInFrame | undefined) {
    this.space = position && position.frame.upright && !turn ? position.bone : 'entity'
    this.samplePosition = positionSampler(position, this.space === 'entity')
    const rotation = turn && rootInterpolant(turn.track)
    this.sampleTurn = turn && rotation ? (time) => turn.frame.twistOf(rotation.evaluate(time)) : () => 0
    this.start = this.at(0)
    this.end = this.at(duration)
    this.lap = { x: this.end.x - this.start.x, z: this.end.z - this.start.z }
    this.lapTurn = signedAngle(this.end.yaw - this.start.yaw)
  }

  /** Adds the weighted delta over the sampled interval, without counting the jump at the loop seam. */
  add(weight: number, into: RootTravel, time: { from: number; to: number; laps: number }): void {
    const { from, to, laps } = time
    const start = this.at(from)
    const end = this.at(to)
    into.turn += weight * this.turnBetween(start, end, laps)
    const { x, z } = this.travelBetween(start, end, laps)
    if (x === 0 && z === 0) return
    const sum = into.byFrame.get(this.space)
    if (sum) {
      sum.x += weight * x
      sum.z += weight * z
    } else {
      into.byFrame.set(this.space, { x: weight * x, z: weight * z })
    }
  }

  private at(time: number): Sample {
    if (this.last?.time === time) return this.last.root
    const root = { ...this.samplePosition(time), yaw: this.sampleTurn(time) }
    this.last = { time, root }
    return root
  }

  private turnBetween(from: Sample, to: Sample, laps: number): number {
    if (laps === 0) return signedAngle(to.yaw - from.yaw)
    if (laps < 0) return -this.turnBetween(to, from, -laps)
    return signedAngle(this.end.yaw - from.yaw) + (laps - 1) * this.lapTurn + signedAngle(to.yaw - this.start.yaw)
  }

  private travelBetween(from: Sample, to: Sample, laps: number): PlanarTravel {
    // Undo only the twist already transferred by the clip, not the first sample's facing.
    const unturn = this.start.yaw - from.yaw
    if (this.lapTurn === 0 || laps === 0) {
      return rotatedIfNeeded({ x: to.x - from.x + laps * this.lap.x, z: to.z - from.z + laps * this.lap.z }, unturn)
    }
    const whole = repeatedTravel(this.lap, this.lapTurn, laps)
    const end = rotated({ x: to.x - this.start.x, z: to.z - this.start.z }, laps * this.lapTurn)
    return rotated({ x: whole.x + end.x + this.start.x - from.x, z: whole.z + end.z + this.start.z - from.z }, unturn)
  }
}

/** Keep the exact upright path, including when the entity itself is turned or scaled. */
function rotatedIfNeeded(travel: PlanarTravel, turn: number): PlanarTravel {
  return turn === 0 ? travel : rotated(travel, turn)
}

function positionSampler(position: RootPositionTrack | undefined, entitySpace: boolean): (time: number) => PlanarTravel {
  if (!position) return () => ({ x: 0, z: 0 })
  const interpolant = rootInterpolant(position.track)
  const point = new THREE.Vector3()
  return (time) => {
    point.fromArray(interpolant.evaluate(time))
    if (entitySpace) point.applyMatrix3(position.frame.basis)
    return { x: point.x, z: point.z }
  }
}
