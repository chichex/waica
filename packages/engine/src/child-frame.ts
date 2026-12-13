import * as THREE from 'three/webgpu'

/**
 * The frame a Child hangs in (ADR 0050): its Parent's world matrix, its x
 * axis negated while the Parent is mirrored (ADR 0060). In an isometric
 * scene a mirrored frame also swaps the logical axes of the Child's position
 * (ADR 0063).
 */
export interface ChildFrame {
  readonly matrix: THREE.Matrix4
  /** Whether it reads the Child's position with its logical axes swapped: see `swapsChildAxes`. */
  readonly swapsAxes: boolean
}

/** A scene's render projection; null keeps logical and render space identical. */
type Projection = 'isometric' | null

/**
 * Whether a frame swaps its Child's logical axes (ADR 0063): its Parent is
 * mirrored in an isometric scene. There `projectIsometric(lx, ly)` draws at
 * `(lx - ly, -(lx + ly) / 2)`, so the screen's mirror swaps the two logical
 * axes, `(x, y) -> (y, x)` (ADR 0062), where the frame's negated x is the
 * screen's mirror only for what the Child draws with: its rotation and
 * scale, which three applies on screen.
 */
export function swapsChildAxes(mirrored: boolean, projection: Projection): boolean {
  return mirrored && projection === 'isometric'
}

const scratch = { inverse: new THREE.Matrix4(), turned: new THREE.Matrix4(), point: new THREE.Vector3() }

/**
 * `matrix` with its position turned a quarter about z, `(x, y) -> (-y, x)`.
 * A swap composed into the frame's matrix would decompose as a quarter turn
 * of the Child's rotation, so its position takes its own path: it turns
 * before the frame applies, and the frame's negated x makes the turn the
 * swap, `(-y, x) -> (y, x)`.
 */
function quarterTurned(matrix: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  const { x, y, z } = scratch.point.setFromMatrixPosition(matrix)
  return out.copy(matrix).setPosition(-y, x, z)
}

/** `matrix` with its position turned back, `(x, y) -> (y, -x)`: `quarterTurned`'s inverse, in place. */
function turnedBack(matrix: THREE.Matrix4): THREE.Matrix4 {
  const { x, y, z } = scratch.point.setFromMatrixPosition(matrix)
  return matrix.setPosition(y, -x, z)
}

/** The world matrix of a Child whose local matrix is `local`, in `frame`. */
export function childWorldMatrix(frame: ChildFrame, local: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  return out.multiplyMatrices(frame.matrix, frame.swapsAxes ? quarterTurned(local, scratch.turned) : local)
}

/** The local matrix that puts a Child at `world` in `frame`: `childWorldMatrix`'s inverse. */
export function childLocalMatrix(frame: ChildFrame, world: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  out.multiplyMatrices(scratch.inverse.copy(frame.matrix).invert(), world)
  return frame.swapsAxes ? turnedBack(out) : out
}
