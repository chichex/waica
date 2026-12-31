// How the tests of the reference scenes read what a scene holds and count what it draws.
import { readFileSync } from 'node:fs'
import { THIRD_PERSON_ART } from '@waica/archetype-third-person'
import { parseGlbDocument, readLighterVersions, readModelCopies, type SceneEntityJson, type SceneJson } from '@waica/engine'
import { versionAt } from '../../../engine/src/model-versions.ts'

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

type Point = readonly [number, number, number]

const apart = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** The same Models as each is drawn from `eye` (issue #487): one for each copy, with the file of the version it has at its distance. The entities that hold them are neither turned nor scaled, or have no copies. */
export function modelsAsDrawn(entities: readonly SceneEntityJson[], eye: Point): Record<string, unknown>[] {
  return entities.flatMap(({ position = [0, 0, 0], components = [] }) => components.filter(({ type }) => type === 'Model').flatMap(({ props = {} }) => {
    const { lighter = [], copies = '', ...own } = props
    const { versions } = readLighterVersions(lighter)
    const [x, y, z = 0] = position
    const places: Point[] = copies === '' ? [[0, 0, 0]] : readModelCopies(copies).places.map((place) => place.position)
    return places.map((place) => {
      const version = versionAt(apart(eye, [x + place[0], y + place[1], z + place[2]]), { starts: versions.map(({ from }) => from), end: Infinity })
      return version === null || version === 0 ? own : { ...own, src: versions[version - 1]?.src }
    })
  }))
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
