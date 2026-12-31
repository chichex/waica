// Test support for the Colliders that take their shape from a glb (issue
// #466), excluded from builds: files made of boxes, the same solid as each of
// the new shapes, and a fixture whose scene may draw Models.
import * as THREE from 'three/webgpu'
import type { LoadedModel } from '../assets/model-backend.js'
import { FakeModelBackend } from '../assets/test-helpers.js'
import type { ColliderShape } from '../components/collider.js'
import { Model } from '../components/model.js'
import type { SceneComponentJson, SceneEntityJson } from '../scene.js'
import { physicsFixture, type PhysicsFixture, type PhysicsFixtureOptions } from '../test-physics-3d.js'

type Point = [number, number, number]

/** The mesh of a box of `size` centred at `centre` in its file, turned by `tilt` degrees about z. */
export function boxMesh(size: Point, centre: Point = [0, 0, 0], tilt = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial())
  mesh.position.set(...centre)
  mesh.rotation.z = (tilt * Math.PI) / 180
  return mesh
}

/** The file that holds a box of that size, centred on its origin. */
export const boxFile = (size: Point): string => `/box/${size.join('x')}.glb`

/** Serves `boxFile` for any size, and the meshes that `files` builds for any other url; `hold` and `failUrl` work as in the fake it extends. */
export class ShapedModels extends FakeModelBackend {
  constructor(private readonly files: Readonly<Record<string, () => THREE.Object3D[]>> = {}) {
    super()
  }

  override async load(url: string): Promise<LoadedModel> {
    const loaded = await super.load(url)
    const [, sizes] = /^\/box\/(.*)\.glb$/.exec(url) ?? []
    const [x = 1, y = 1, z = 1] = (sizes ?? '').split('x').map(Number)
    const meshes = sizes === undefined ? this.files[url]?.() : [boxMesh([x, y, z])]
    if (!meshes) return loaded
    loaded.scene.clear()
    for (const mesh of meshes) loaded.scene.add(mesh)
    return loaded
  }
}

/** An entity that draws a file and collides with its shape; `extra` are the components after its Model and its Collider. */
export function modelled(name: string, src: string, { position = [0, 0, 0], extra = [], ...collider }: { position?: Point; extra?: SceneComponentJson[]; shape: ColliderShape } & Record<string, unknown>): SceneEntityJson {
  return { name, position, components: [{ type: 'Model', props: { src } }, { type: 'Collider', props: collider }, ...extra] }
}

/** A solid of that size as one of the shapes: a cylinder is as wide as the size's x. */
export function solidOf(shape: ColliderShape, { name, position, size, ...rest }: { name: string; position: Point; size: Point; extra?: SceneComponentJson[] } & Record<string, unknown>): SceneEntityJson {
  if (shape === 'mesh' || shape === 'hull') return modelled(name, boxFile(size), { shape, position, ...rest })
  const { extra = [], ...collider } = rest
  return { name, position, components: [{ type: 'Collider', props: { shape, size, radius: size[0] / 2, height: size[1], ...collider } }, ...extra] }
}

export interface ModelledFixture extends PhysicsFixture {
  models: ShapedModels
}

/** `physicsFixture` for scenes with Models, whose files `models` serves. */
export async function modelledFixture(entities: SceneEntityJson[], options: PhysicsFixtureOptions & { models?: ShapedModels } = {}): Promise<ModelledFixture> {
  const { models = new ShapedModels(), components, game, ...rest } = options
  const fixture = await physicsFixture(entities, { ...rest, components: { Model, ...components }, game: { models, ...game } })
  return { ...fixture, models }
}
