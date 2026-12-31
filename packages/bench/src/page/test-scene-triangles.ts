// How the tests of the reference scenes read what a scene holds and count what it draws.
import { readFileSync } from 'node:fs'
import { THIRD_PERSON_ART } from '@waica/archetype-third-person'
import { parseGlbDocument, readModelCopies, type SceneJson } from '@waica/engine'

const ARCHETYPE_ASSETS = new URL('../../../archetype-third-person/assets/', import.meta.url)

/** The props of every component of `type` in the scene. */
export function propsOfAll(scene: SceneJson, type: string): Record<string, unknown>[] {
  return scene.entities
    .flatMap((entity) => entity.components ?? [])
    .flatMap((component) => (component.type === type ? [component.props ?? {}] : []))
}

/** The glb a Model's src names: the archetype's for a `waica:` uri, else the file of `project`. */
export function readModel(src: string, project: URL): Uint8Array {
  const art = THIRD_PERSON_ART.find(({ uri }) => uri === src)
  return readFileSync(art ? new URL(art.file, ARCHETYPE_ASSETS) : new URL(src, project))
}

interface GltfMeshes {
  nodes: { mesh?: number }[]
  meshes: { primitives: { indices: number }[] }[]
  accessors: { count: number }[]
}

/** The triangles a glb draws: those of the mesh of each node. */
export function glbTriangles(bytes: Uint8Array): number {
  const document = parseGlbDocument(bytes)
  if (!document) throw new Error('not a glb')
  const { nodes, meshes, accessors } = document as unknown as GltfMeshes
  const indices = nodes
    .flatMap(({ mesh }) => (mesh === undefined ? [] : (meshes[mesh]?.primitives ?? [])))
    .map((primitive) => accessors[primitive.indices]?.count ?? 0)
  return indices.reduce((sum, count) => sum + count, 0) / 3
}

const BOX_TRIANGLES = 12

/** How many times a Model with these props draws its piece. */
export function timesDrawn({ copies = '' }: Record<string, unknown>): number {
  return copies === '' ? 1 : readModelCopies(copies).places.length
}

/** The triangles that Models with these props draw, all together and with nothing out of view; `read` gives the glb of a src. */
export function modelTriangles(models: readonly Record<string, unknown>[], read: (src: string) => Uint8Array): number {
  const perFile = new Map<string, number>()
  const triangles = ({ src, shape }: Record<string, unknown>): number => {
    if (typeof src !== 'string') {
      if (shape !== 'box') throw new Error(`count the triangles of the shape ${String(shape)} here`)
      return BOX_TRIANGLES
    }
    const counted = perFile.get(src) ?? glbTriangles(read(src))
    perFile.set(src, counted)
    return counted
  }
  return models.reduce((sum, props) => sum + triangles(props) * timesDrawn(props), 0)
}
