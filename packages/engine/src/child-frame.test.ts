import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { childLocalMatrix, childWorldMatrix, swapsChildAxes, type ChildFrame } from './child-frame.js'

// ADR 0063: a mirrored frame in an isometric scene swaps its child's logical
// axes for where it stands, and keeps the x mirror for how it turns and draws.

const round = (values: readonly number[]): number[] => values.map((value) => Number(value.toFixed(6)) || 0)

/** A parent at (4, 2) whose frame is mirrored along x, as a flipped sprite or a negative x scale makes it. */
const mirroredAt = (swapsAxes: boolean): ChildFrame => ({
  matrix: new THREE.Matrix4().compose(new THREE.Vector3(4, 2, 0), new THREE.Quaternion(), new THREE.Vector3(-1, 1, 1)),
  swapsAxes,
})

const local = (x: number, y: number, degrees = 0): THREE.Matrix4 =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, 0),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(degrees)),
    new THREE.Vector3(1, 1, 1),
  )

/** A matrix as its position, its rotation about z in degrees and its scale. */
function poseOf(matrix: THREE.Matrix4): { position: number[]; turn: number; scale: number[] } {
  const [position, quaternion, scale] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()]
  matrix.decompose(position, quaternion, scale)
  const turn = Number(THREE.MathUtils.radToDeg(new THREE.Euler().setFromQuaternion(quaternion).z).toFixed(4)) || 0
  return { position: round(position.toArray()), turn, scale: round(scale.toArray()) }
}

describe('swapsChildAxes', () => {
  /** A frame at the origin with this scale and turn about z. */
  const frame = (scale: [number, number, number], degrees = 0): THREE.Matrix4 =>
    new THREE.Matrix4().compose(
      new THREE.Vector3(),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(degrees)),
      new THREE.Vector3(...scale),
    )

  it('swaps in an isometric scene a frame that mirrors the screen’s plane, along x or along y', () => {
    expect([frame([-1, 1, 1]), frame([1, -1, 1]), frame([-2, 1, 1], 30)].map((matrix) => swapsChildAxes(matrix, 'isometric'))).toEqual([true, true, true])
  })

  it('does not swap a half turn, an unmirrored frame, a negative z scale or any frame outside an isometric scene', () => {
    const frames = [frame([-1, -1, 1]), frame([1, 1, 1], 180), frame([1, 1, -1])]
    expect(frames.map((matrix) => swapsChildAxes(matrix, 'isometric'))).toEqual([false, false, false])
    expect(swapsChildAxes(frame([-1, 1, 1]), null)).toBe(false)
  })
})

describe('childWorldMatrix', () => {
  it('negates the logical x of a position in a frame that does not swap', () => {
    expect(poseOf(childWorldMatrix(mirroredAt(false), local(0.5, -0.5, 30), new THREE.Matrix4()))).toEqual({ position: [3.5, 1.5, 0], turn: -30, scale: [-1, 1, 1] })
  })

  it('swaps it in one that does, and turns and scales the child as the x mirror does: no quarter turn', () => {
    expect(poseOf(childWorldMatrix(mirroredAt(true), local(0.5, -0.5, 30), new THREE.Matrix4()))).toEqual({ position: [3.5, 2.5, 0], turn: -30, scale: [-1, 1, 1] })
  })

  it('leaves the local matrix it reads as it was', () => {
    const child = local(0.5, -0.5)
    childWorldMatrix(mirroredAt(true), child, new THREE.Matrix4())
    expect(poseOf(child).position).toEqual([0.5, -0.5, 0])
  })
})

describe('childLocalMatrix', () => {
  it.each([false, true])('gives back the local matrix childWorldMatrix placed (swapping: %s)', (swapsAxes) => {
    const frame = mirroredAt(swapsAxes)
    const world = childWorldMatrix(frame, local(0.5, -0.25, 30), new THREE.Matrix4())
    expect(poseOf(childLocalMatrix(frame, world, new THREE.Matrix4()))).toEqual({ position: [0.5, -0.25, 0], turn: 30, scale: [1, 1, 1] })
  })

  it('reads a point west of its parent on screen as its mirror image east of it, swapped', () => {
    const west = new THREE.Matrix4().makeTranslation(3, 2, 0)
    expect(poseOf(childLocalMatrix(mirroredAt(true), west, new THREE.Matrix4())).position).toEqual([0, -1, 0])
  })
})
