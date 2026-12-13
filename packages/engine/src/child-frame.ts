import * as THREE from 'three/webgpu'

/**
 * The frame a Child hangs in (ADR 0050): its Parent's world matrix, its x
 * axis negated while the Parent is mirrored (ADR 0060). In an isometric
 * scene a frame that mirrors also swaps the logical axes of the Child's
 * position (ADR 0063).
 */
export interface ChildFrame {
  readonly matrix: THREE.Matrix4
  /** Whether it reads the Child's position with its logical axes swapped: what `swapsChildAxes` says of `matrix`. */
  swapsAxes: boolean
}

/** A scene's render projection; null keeps logical and render space identical. */
type Projection = 'isometric' | null

const scratch = {
  inverse: new THREE.Matrix4(),
  turned: new THREE.Matrix4(),
  point: new THREE.Vector3(),
  axes: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const,
}

/**
 * Whether the frame `matrix` swaps its Child's logical axes (ADR 0063): in
 * an isometric scene, a frame that mirrors the screen's plane, its in-plane
 * determinant negative. That is a Parent whose x scale is negative or whose
 * sprite draws flipped (a horizontal mirror), or whose y scale is negative
 * (a vertical one), but not two of them, which make a half turn; read off
 * the matrix, it holds whatever three's decomposition makes of a Child's
 * world scale (a vertical mirror decomposes as a negative x scale and a half
 * turn). There `projectIsometric(lx, ly)` draws at `(lx - ly, -(lx + ly) / 2)`,
 * so the screen's mirror swaps the logical axes (ADR 0062), where the frame's
 * own reflection is the screen's only for what the Child draws with: its
 * rotation and scale, which three applies on screen.
 */
export function swapsChildAxes(matrix: THREE.Matrix4, projection: Projection): boolean {
  if (projection !== 'isometric') return false
  const [x, y, z] = scratch.axes
  matrix.extractBasis(x, y, z)
  return x.x * y.y - x.y * y.x < 0
}

/**
 * `matrix` with its position turned a quarter about z, `(x, y) -> (-y, x)`.
 * A swap composed into the frame's matrix would decompose as a quarter turn
 * of the Child's rotation, so its position takes its own path: it turns
 * before the frame applies, and the frame's reflection makes the turn the
 * screen's mirror: the swap, `(-y, x) -> (y, x)`, under a negated x, and
 * `(-y, x) -> (-y, -x)` under a negated y.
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
