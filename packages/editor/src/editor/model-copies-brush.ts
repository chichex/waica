// The brush that paints and erases the copies of a Model (issue #489): its
// options, the copies that a move of it adds or takes away, measured in metres
// of the world, and the text they leave in the scene. It knows nothing of the
// pointer or the camera, which viewport-copies-paint.ts brings.
import { THREE, writeModelCopies, type ModelCopy } from '@waica/engine'

/** The brush as the inspector sets it, one for the whole editor. The scene never holds it. */
export interface CopiesBrush {
  /** The entity whose Model it paints. */
  readonly entity: string
  readonly mode: 'off' | 'paint' | 'erase'
  /** In metres of the world, whatever the scale of the entity. */
  readonly radius: number
  /** Copies per square metre, which says how far from each other they are (`spacingOf`). */
  readonly density: number
  /** How far a copy may be turned about the vertical, to either side, in degrees. */
  readonly turn: number
  /** How much bigger or smaller than the model a copy may be, in percent. */
  readonly scale: number
}

export const DEFAULT_COPIES_BRUSH: CopiesBrush = { entity: '', mode: 'off', radius: 2, density: 1, turn: 180, scale: 20 }

export type CopiesBrushOption = 'radius' | 'density' | 'turn' | 'scale'

const LIMITS: Readonly<Record<CopiesBrushOption, readonly [min: number, max: number]>> = {
  radius: [0.1, 50],
  density: [0.01, 100],
  turn: [0, 180],
  // Short of 100, where a copy could be nothing.
  scale: [0, 90],
}

/** The brush with one option changed, held to its limits; as it was for a value that is no number. */
export function withBrushOption(brush: CopiesBrush, option: CopiesBrushOption, value: number): CopiesBrush {
  if (!Number.isFinite(value)) return brush
  const [min, max] = LIMITS[option]
  return { ...brush, [option]: Math.min(Math.max(value, min), max) }
}

/** The least distance between two copies, in metres. */
export const spacingOf = ({ density }: Pick<CopiesBrush, 'density'>): number => 1 / Math.sqrt(density)

/** A copy and where in the world its origin is. */
export interface StandingCopy {
  readonly copy: ModelCopy
  readonly at: THREE.Vector3
}

/** The copies of an entity whose node is at `frame`, where they stand in the world. */
export function standingCopies(copies: readonly ModelCopy[], frame: THREE.Matrix4): StandingCopy[] {
  return copies.map((copy) => ({ copy, at: new THREE.Vector3(...copy.position).applyMatrix4(frame) }))
}

/** The brush going over `path`, from where the pointer was to where it is, so a fast drag of the eraser leaves nothing behind. */
export interface BrushMove {
  readonly brush: CopiesBrush
  readonly path: THREE.Line3
}

/** Whether the brush went over `at`: within its radius of the path, height included. */
function wentOver({ brush, path }: BrushMove, at: THREE.Vector3): boolean {
  return path.closestPointToPoint(at, true, new THREE.Vector3()).distanceTo(at) <= brush.radius
}

/** The copies that a move of the eraser leaves. */
export function eraseCopies(copies: readonly StandingCopy[], move: BrushMove): StandingCopy[] {
  return copies.filter(({ at }) => !wentOver(move, at))
}

/** What new copies are painted on. */
export interface PaintedGround {
  /** The world matrix of the node of the entity that draws them. */
  readonly frame: THREE.Matrix4
  /** The surface that a copy tried at `spot` rests on; null for none. */
  readonly surfaceAt: (spot: THREE.Vector3) => THREE.Vector3 | null
  /** From 0 up to 1, as `Math.random`. */
  readonly random: () => number
}

/** The most copies a move tries, since each one is a ray against every Model of the scene: a dense brush or a fast drag leaves it sparser, and going over it again fills it in. */
const MAX_TRIES = 24
/** Tries for each copy there is room for: chance takes many to where there is none. */
const TRIES_PER_COPY = 2

function triesOf({ brush: { radius, density }, path }: BrushMove): number {
  const area = Math.PI * radius ** 2 + 2 * radius * path.distance()
  return Math.min(Math.ceil(area * density * TRIES_PER_COPY), MAX_TRIES)
}

/** A place by chance under the brush when it is `along` its path, from 0 to 1, as high as the pointer is there. */
function spotUnder({ brush, path }: BrushMove, along: number, random: () => number): THREE.Vector3 {
  const angle = random() * Math.PI * 2
  // The root spreads them evenly over the circle, not towards its middle.
  const away = Math.sqrt(random()) * brush.radius
  return path.at(along, new THREE.Vector3()).add(new THREE.Vector3(Math.cos(angle) * away, 0, Math.sin(angle) * away))
}

const triple = ({ x, y, z }: THREE.Vector3): [number, number, number] => [x, y, z]

/**
 * The model as its entity shows it, leaning and as big as it is there, taken
 * to `at` and turned about the vertical of the world and scaled by chance; in
 * the frame of the entity, as a scene holds it.
 */
function copyAt(at: THREE.Vector3, { turn, scale }: CopiesBrush, { frame, random }: PaintedGround): ModelCopy {
  const turned = THREE.MathUtils.degToRad((random() * 2 - 1) * turn)
  const sized = 1 + ((random() * 2 - 1) * scale) / 100
  const world = new THREE.Matrix4()
    .makeRotationY(turned)
    .scale(new THREE.Vector3().setScalar(sized))
    .multiply(frame.clone().setPosition(0, 0, 0))
    .setPosition(at)
  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  const size = new THREE.Vector3()
  frame.clone().invert().multiply(world).decompose(position, quaternion, size)
  const { x, y, z } = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ')
  const degrees = THREE.MathUtils.radToDeg
  return { position: triple(position), rotation: [degrees(x), degrees(y), degrees(z)], scale: triple(size) }
}

/** The copies there were and the ones that a move of the brush adds: none closer to another than its density says, nor out of its circle. */
export function paintCopies(copies: readonly StandingCopy[], move: BrushMove, ground: PaintedGround): StandingCopy[] {
  // An entity scaled to nothing along an axis is flat (but for what rounding leaves): no place in its frame puts a copy in the world.
  if (Math.abs(ground.frame.determinant()) < Number.EPSILON) return [...copies]
  const spacing = spacingOf(move.brush)
  const painted = [...copies]
  const tries = triesOf(move)
  for (let index = 0; index < tries; index += 1) {
    // One in each stretch of the path, so chance leaves none of it bare.
    const at = ground.surfaceAt(spotUnder(move, (index + ground.random()) / tries, ground.random))
    if (!at || !wentOver(move, at) || painted.some((other) => other.at.distanceTo(at) < spacing)) continue
    painted.push({ at, copy: copyAt(at, move.brush, ground) })
  }
  return painted
}

/** What the scene holds for these copies: with none, the empty text of a Model that draws one model (ADR 0078). */
export function copiesText(copies: readonly StandingCopy[]): string {
  return copies.length === 0 ? '' : writeModelCopies(copies.map(({ copy }) => copy))
}
