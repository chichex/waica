// The wind that moves a Model (issue #490, ADR 0083): how its three fields are read, and what the shader does with them.
import { dot, Fn, modelWorldMatrix, modelWorldMatrixInverse, positionGeometry, positionLocal, saturate, sin, uniform, vec3, vec4 } from 'three/tsl'
import * as THREE from 'three/webgpu'
import type { SceneMesh } from './assets/model-geometry.js'
import { isFiniteNumber, shown } from './model-copies.js'

/** The wind of a Model, by the names its fields have in a scene file. */
export interface ModelWind {
  /** How far the top of the Model goes to each side, in world units (metres) whatever its scale; 0 is no wind. */
  readonly wind: number
  /** How many times a second it goes and comes back. */
  readonly windSpeed: number
  /** The materials of the file that it moves, by name; none named, all of them. */
  readonly windMaterials: readonly string[]
}

export interface ModelWindRead extends ModelWind {
  /** One for each field that cannot be read, such as `wind must be a number of 0 or more; got -1`. That field has its default. */
  readonly problems: readonly string[]
}

const NO_WIND: ModelWind = { wind: 0, windSpeed: 0.5, windMaterials: [] }

const isAmount = (value: unknown): value is number => isFiniteNumber(value) && value >= 0
const isName = (value: unknown): value is string => typeof value === 'string'
const areNames = (value: unknown): value is string[] => Array.isArray(value) && value.every(isName)

/** What is wrong with a list that is not of names. */
function namesProblem(value: unknown): string {
  if (!Array.isArray(value)) return `windMaterials must be a list of names; got ${shown(value)}`
  const wrong = value.findIndex((name) => !isName(name))
  return `windMaterials must have only names; entry ${wrong + 1} is ${shown(value[wrong])}`
}

/**
 * Reads the wind of a Model, any of its fields or all of them. It never
 * throws: a field left out has its default, and so has one that cannot be
 * read, with a problem that says why.
 */
export function readModelWind({ wind = NO_WIND.wind, windSpeed = NO_WIND.windSpeed, windMaterials = NO_WIND.windMaterials }: Partial<Record<keyof ModelWind, unknown>>): ModelWindRead {
  const problems: string[] = []
  if (!isAmount(wind)) problems.push(`wind must be a number of 0 or more; got ${shown(wind)}`)
  if (!isAmount(windSpeed)) problems.push(`windSpeed must be a number of 0 or more; got ${shown(windSpeed)}`)
  if (!areNames(windMaterials)) problems.push(namesProblem(windMaterials))
  return {
    wind: isAmount(wind) ? wind : NO_WIND.wind,
    windSpeed: isAmount(windSpeed) ? windSpeed : NO_WIND.windSpeed,
    windMaterials: areNames(windMaterials) ? windMaterials : NO_WIND.windMaterials,
    problems,
  }
}

/** The wind of a live Model: its fields, which the next draw reads, and the time of its game. */
export class LiveWind implements ModelWind {
  wind = NO_WIND.wind
  windSpeed = NO_WIND.windSpeed
  windMaterials = NO_WIND.windMaterials

  constructor(private readonly now: () => number) {}

  /** Where it is between going and coming back, in radians. It stays within one turn, so a long game keeps it exact on the GPU. */
  get turn(): number {
    return 2 * Math.PI * ((this.now() * this.windSpeed) % 1)
  }
}

/** Where the wind blows to: the same way for every Model, turned or not. */
export const WIND_DIRECTION = new THREE.Vector3(0.8, 0, 0.6)
/** How much later the sway comes for each world unit along the wind, in radians: a wave some 12 units long, so the copies of a meadow do not go all at once. */
const WAVE = 0.5

/** How the wind moves one mesh. */
export interface Sway {
  readonly wind: LiveWind
  /** How high a vertex is in its Model, 0 at the base and 1 at the top: the dot product of this and `(x, y, z, 1)`. */
  readonly rise: THREE.Vector4
}

interface MeshSway extends Sway {
  /** What three culls the mesh by, once `growBall` measured it. */
  readonly ball: THREE.Sphere
}

const sways = new WeakMap<THREE.Object3D, MeshSway>()

/** Says how the wind moves a mesh, or that it does not: the material that every such mesh shares reads it in each draw. */
export function setSway(mesh: SceneMesh, sway: Sway | null): void {
  const before = sways.get(mesh)
  if (before && Reflect.get(mesh, 'boundingSphere') === before.ball) Reflect.deleteProperty(mesh, 'boundingSphere')
  if (sway) sways.set(mesh, { ...sway, ball: new THREE.Sphere() })
  else sways.delete(mesh)
}

/** How the wind moves a mesh; null for one that it does not. */
export const swayOf = (mesh: THREE.Object3D | null): Sway | null => (mesh && sways.get(mesh)) ?? null

/**
 * `Sway.rise` for a mesh that stands at `place` in the frame where `bounds` is
 * the box of its whole Model: a leaf moves by how high it is in the tree. What
 * has no height, as a plane lying on the ground, has no top to move.
 */
export function riseIn(bounds: THREE.Box3, place: THREE.Matrix4): THREE.Vector4 {
  const size = bounds.getSize(new THREE.Vector3())
  // Asked this way round, a box that is not of numbers has no height either.
  if (!(size.y > size.length() * 1e-6)) return new THREE.Vector4(0, 0, 0, 0)
  return new THREE.Vector4(0, 1, 0, -bounds.min.y).applyMatrix4(place.clone().transpose()).divideScalar(size.y)
}

/** How far the wind can take a point of a mesh, in the frame of the mesh, whose world matrix is current. */
export function windReach(mesh: THREE.Object3D): number {
  const wind = swayOf(mesh)?.wind.wind ?? 0
  if (wind === 0) return 0
  const { x, y, z } = new THREE.Vector3().setFromMatrixScale(mesh.matrixWorld)
  return wind / Math.min(x, y, z)
}

/**
 * Grows the ball that three culls a mesh by, before a frame, so a top that only
 * the wind takes into view is drawn. It is the mesh's own: the one of its
 * geometry, which other Models share and a click looks at, stays as it was.
 * One with a skeleton, or that is many instances, measures its own and keeps it.
 */
export function growBall(mesh: SceneMesh): void {
  const sway = sways.get(mesh)
  if (!sway || mesh instanceof THREE.SkinnedMesh || mesh instanceof THREE.InstancedMesh) return
  const { geometry } = mesh
  if (geometry.boundingSphere === null) geometry.computeBoundingSphere()
  if (geometry.boundingSphere) sway.ball.copy(geometry.boundingSphere)
  mesh.updateWorldMatrix(true, false)
  sway.ball.radius += windReach(mesh)
  Object.assign(mesh, { boundingSphere: sway.ball })
}

/**
 * Where a vertex goes with the wind. three has already put it where its copy or
 * its skeleton has it, and carries this node into the shadow maps and the
 * ambient occlusion. The sway is worked out in the world, so it has the same
 * direction and the same metres whatever the turn and the scale of the mesh,
 * and a lighter version goes on where the one before it was.
 */
function swayedPosition(): THREE.Node<'vec3'> {
  const rise = uniform(new THREE.Vector4()).onObjectUpdate(({ object }) => swayOf(object)?.rise)
  const reach = uniform(0).onObjectUpdate(({ object }) => swayOf(object)?.wind.wind ?? 0)
  const turn = uniform(0).onObjectUpdate(({ object }) => swayOf(object)?.wind.turn)
  const direction = vec3(WIND_DIRECTION.x, WIND_DIRECTION.y, WIND_DIRECTION.z)
  // Where its skeleton has it, as the box of the Model was measured; for a copy, before it goes to the place of its own.
  const inModel = Fn(({ object }: THREE.NodeBuilder) => ((object as Partial<THREE.InstancedMesh>).isInstancedMesh === true ? positionGeometry : positionLocal))()
  const height = saturate(dot(rise, vec4(inModel, 1)))
  const along = dot(modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz, direction)
  // Squared, it bends: the lower half moves by a quarter.
  const moved = height.mul(height).mul(reach).mul(sin(turn.sub(along.mul(WAVE))))
  return positionLocal.add(modelWorldMatrixInverse.mul(vec4(direction.mul(moved), 0)).xyz)
}

/** The `positionNode` of every material that the wind moves: one node, so they all share their shader with the others of their kind. */
export const SWAYED_POSITION = swayedPosition()
