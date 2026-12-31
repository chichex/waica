import type { ModelGeometry } from '../assets/model-geometry.js'
import type { Collider } from '../components/collider.js'
import { Model } from '../components/model.js'
import { hasHeightmap, heightmapSurface } from '../model-heightmap.js'
import { RigidBody } from '../components/rigid-body.js'
import type { RapierColliderDesc, RapierModule } from './rapier-module.js'

interface Vector {
  x: number
  y: number
  z: number
}

/** A Rapier shape, and where its own centre is from the entity's position and the Collider's offset. */
export interface PlacedShape {
  readonly desc: RapierColliderDesc
  readonly centre: Vector
}

/**
 * Why a Collider that takes its Model's shape has no body (issue #466):
 * `loading` until the file arrives; `unpaired` while no Model beside it draws
 * a file, which is no problem yet when the Model comes after the Collider;
 * `refused` when no body can be made of what there is.
 */
export interface ModelShapeGap {
  readonly state: 'loading' | 'unpaired' | 'refused'
  readonly reason: string
}

/** What a Collider that takes its Model's shape is built from, or why there is nothing to build it from. */
export type ModelShapeSource = { readonly state: 'ready'; readonly geometry: ModelGeometry; readonly translationOnly?: boolean } | ModelShapeGap

/** Looks for the triangles of the Model beside a Collider of shape `mesh` or `hull`. */
export function modelShapeSource({ shape, entity, game }: Collider): ModelShapeSource {
  if (shape === 'mesh' && entity.has(RigidBody)) {
    return { state: 'refused', reason: 'a mesh is for the fixed things and the sensors of the level; a hull is the shape for a RigidBody' }
  }
  const ground = entity.components.find(hasHeightmap)
  if (ground) return heightmapSurface(ground)
  const src = entity.get(Model)?.src
  if (!src) return { state: 'unpaired', reason: `a ${shape} needs a Model with a glb (src) on the same entity` }
  const geometry = game.assets.modelGeometry(src)
  if (!geometry) return { state: 'loading', reason: 'the file of its Model is still loading' }
  if (geometry.problem !== null) return { state: 'refused', reason: `the file of its Model ${geometry.problem}` }
  return { state: 'ready', geometry }
}

/** The vertices at the entity's scale. */
function scaled(vertices: Float32Array, scale: Vector): Float32Array {
  const axes = [scale.x, scale.y, scale.z]
  return vertices.map((value, at) => value * (axes[at % 3] ?? 1))
}

/** The triangles with their other side out. */
function turned(indices: Uint32Array): Uint32Array {
  return indices.map((_, at) => indices[at % 3 === 0 ? at : at % 3 === 1 ? at + 1 : at - 1] ?? 0)
}

/** The mean of the points: always inside their hull, whatever the origin of the file. */
function meanOf(points: Float32Array): Vector {
  const mean = { x: 0, y: 0, z: 0 }
  const count = points.length / 3
  for (let at = 0; at < points.length; at += 3) {
    mean.x += (points[at] ?? 0) / count
    mean.y += (points[at + 1] ?? 0) / count
    mean.z += (points[at + 2] ?? 0) / count
  }
  return mean
}

/**
 * The Rapier shape of a Model's triangles at the entity's scale. A `mesh` is a
 * surface: its inner edges are smoothed so nothing trips on the joint of two
 * triangles, and it is not told which side is out, so it has no inside. A
 * `hull` is centred within itself, as a box is, since the character controller
 * casts its rays from a collider's centre. Throws when the scale leaves
 * vertices Rapier cannot take.
 */
export function modelShapeDesc(R: RapierModule, { shape, geometry }: { shape: 'mesh' | 'hull'; geometry: ModelGeometry }, scale: Vector): PlacedShape {
  const points = scaled(geometry.vertices, scale)
  // The file's own are finite (`readModelGeometry`): the scale took this one too far.
  if (!points.every(Number.isFinite)) throw new RangeError('a vertex is not three finite numbers at the scale of its entity')
  if (shape === 'mesh') {
    const mirrored = scale.x * scale.y * scale.z < 0
    const indices = mirrored ? turned(geometry.indices) : geometry.indices
    return { desc: R.ColliderDesc.trimesh(points, indices, R.TriMeshFlags.FIX_INTERNAL_EDGES), centre: { x: 0, y: 0, z: 0 } }
  }
  const centre = meanOf(points)
  const offsets = [centre.x, centre.y, centre.z]
  const desc = R.ColliderDesc.convexHull(points.map((value, at) => value - (offsets[at % 3] ?? 0)))
  if (!desc) throw new RangeError('the vertices have no convex hull')
  return { desc, centre }
}
