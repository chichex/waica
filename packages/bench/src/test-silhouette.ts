// What the tests of the generated art compare a piece and its lighter version by: the pixels each covers from the forest's
// camera, drawn here one triangle at a time, since these tests have no GPU.
import * as THREE from 'three'
import { loadMeshes } from './test-glb.ts'

const [WIDTH, HEIGHT] = [1280, 720]
const CAMERA_HEIGHT = 5.2
/** The side of the squares that `compareSilhouettes` looks at, in pixels. */
const CELL = 8

/** The forest's camera, with what stands at the origin `distance` units away. */
function cameraAt(distance: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(55, WIDTH / HEIGHT, 0.1, 1000)
  const back = Math.sqrt(distance ** 2 - CAMERA_HEIGHT ** 2)
  camera.position.set(0, CAMERA_HEIGHT, back)
  camera.lookAt(0, CAMERA_HEIGHT - 4, back - 23)
  camera.updateMatrixWorld()
  return camera
}

type Point = readonly [x: number, y: number]

/** Twice the area of a triangle, negative when it turns the other way. */
const turn = (a: Point, b: Point, c: Point): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

/** Marks the pixels whose centre a triangle covers. */
function fill(covered: Uint8Array, corners: readonly [Point, Point, Point]): void {
  const [a, b, c] = corners
  const area = turn(a, b, c)
  if (area === 0) return
  const range = (axis: 0 | 1, size: number): [number, number] => {
    const values = corners.map((corner) => corner[axis])
    return [Math.max(0, Math.floor(Math.min(...values))), Math.min(size - 1, Math.ceil(Math.max(...values)))]
  }
  const [[left, right], [top, bottom]] = [range(0, WIDTH), range(1, HEIGHT)]
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const at: Point = [x + 0.5, y + 0.5]
      const sides = [turn(a, b, at), turn(b, c, at), turn(c, a, at)]
      if (sides.every((side) => side * area >= 0)) covered[y * WIDTH + x] = 1
    }
  }
}

/** The pixels, 1 or 0, that a glb at the origin covers from `distance` units away. */
export async function silhouette(bytes: Uint8Array, distance: number): Promise<Uint8Array> {
  const camera = cameraAt(distance)
  const covered = new Uint8Array(WIDTH * HEIGHT)
  for (const { geometry } of await loadMeshes(bytes)) {
    const position = geometry.getAttribute('position')
    const points = Array.from({ length: position.count }, (_, vertex): Point => {
      const { x, y } = new THREE.Vector3().fromBufferAttribute(position, vertex).project(camera)
      return [((x + 1) / 2) * WIDTH, ((1 - y) / 2) * HEIGHT]
    })
    const index = geometry.getIndex()
    const corner = (at: number): Point => points[index?.getX(at) ?? at] ?? [0, 0]
    for (let first = 0; first < (index?.count ?? 0); first += 3) fill(covered, [corner(first), corner(first + 1), corner(first + 2)])
  }
  return covered
}

/** How much of each cell is covered, from 0 to 1. */
function cells(covered: Uint8Array): Float32Array {
  const across = WIDTH / CELL
  const shares = new Float32Array(across * (HEIGHT / CELL))
  for (const [pixel, value] of covered.entries()) {
    const cell = Math.floor(Math.floor(pixel / WIDTH) / CELL) * across + Math.floor((pixel % WIDTH) / CELL)
    shares[cell] = (shares[cell] ?? 0) + value / CELL ** 2
  }
  return shares
}

export interface SilhouetteDifference {
  /** The area of the second over the area of the first. */
  area: number
  /** How much of the first is covered less, or more, cell by cell: 0 for the same picture seen from a few steps back. */
  moved: number
}

export function compareSilhouettes(first: Uint8Array, second: Uint8Array): SilhouetteDifference {
  const [one, other] = [cells(first), cells(second)]
  const sum = (values: Float32Array): number => values.reduce((total, value) => total + value, 0)
  return { area: sum(other) / sum(one), moved: one.reduce((total, share, cell) => total + Math.abs(share - (other[cell] ?? 0)), 0) / sum(one) }
}
