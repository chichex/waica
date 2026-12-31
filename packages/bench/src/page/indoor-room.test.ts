import { readFileSync } from 'node:fs'
import { THIRD_PERSON_ART } from '@waica/archetype-third-person'
import { parseGlbDocument, type SceneComponentJson } from '@waica/engine'
import { describe, expect, it } from 'vitest'
import { ROOM_REGISTRY, ROOM_SCENE } from '../../indoor-room/src/room.ts'
import { indoorRoom } from './indoor-room.ts'

const PROJECT = new URL('../../indoor-room/', import.meta.url)
const ARCHETYPE_ASSETS = new URL('../../../archetype-third-person/assets/', import.meta.url)

const components: SceneComponentJson[] = ROOM_SCENE.entities.flatMap((entity) => entity.components ?? [])
const propsOfAll = (type: string): Record<string, unknown>[] =>
  components.flatMap((component) => (component.type === type ? [component.props ?? {}] : []))

/** The glb a Model's src names: the archetype's for a `waica:` uri, else the Project's own. */
function modelFile(src: string): URL {
  const art = THIRD_PERSON_ART.find(({ uri }) => uri === src)
  return art ? new URL(art.file, ARCHETYPE_ASSETS) : new URL(src, PROJECT)
}

interface GltfMeshes {
  nodes: { mesh?: number }[]
  meshes: { primitives: { indices: number }[] }[]
  accessors: { count: number }[]
}

/** The triangles a glb draws: those of the mesh of each node. */
function glbTriangles(src: string): number {
  const document = parseGlbDocument(readFileSync(modelFile(src)))
  if (!document) throw new Error(`${src} is not a glb`)
  const { nodes, meshes, accessors } = document as unknown as GltfMeshes
  const indices = nodes
    .flatMap(({ mesh }) => (mesh === undefined ? [] : (meshes[mesh]?.primitives ?? [])))
    .map((primitive) => accessors[primitive.indices]?.count ?? 0)
  return indices.reduce((sum, count) => sum + count, 0) / 3
}

const BOX_TRIANGLES = 12

function modelTriangles({ src, shape }: Record<string, unknown>): number {
  if (typeof src === 'string') return glbTriangles(src)
  if (shape !== 'box') throw new Error(`count the triangles of the shape ${String(shape)} here`)
  return BOX_TRIANGLES
}

describe('the indoor reference scene (issue #435)', () => {
  it('draws about 225,000 triangles, from the glbs it repeats', () => {
    const total = propsOfAll('Model').reduce((sum, props) => sum + modelTriangles(props), 0)

    expect(total).toBeGreaterThan(225_000 * 0.95)
    expect(total).toBeLessThan(225_000 * 1.05)
  })

  it('is lit by four warm PointLights with shadows and nothing else', () => {
    const lights = propsOfAll('PointLight')

    expect(lights).toHaveLength(4)
    for (const light of lights) expect(light).toMatchObject({ color: '#ffb060', castShadows: true })
    expect([...propsOfAll('Sun'), ...propsOfAll('SpotLight')]).toEqual([])
    // No limit of lights with shadows: `--shadow-lights` sets one live, so the room stays comparable with every measurement of #432.
    expect(ROOM_SCENE.render?.shadows).toEqual({ quality: 'medium', maxDistance: 40 })
  })

  it('has one animated character, seen by a fixed camera', () => {
    expect(propsOfAll('Animator')).toEqual([{ initialClip: 'Idle' }])
    expect(ROOM_SCENE.camera?.kind).toBe('perspective')
    expect(ROOM_SCENE.camera?.follow).toBeUndefined()
  })
})

describe('the indoor-room scenario', () => {
  it("measures the Project's own scene and registry, for the shadow workloads' frames", () => {
    const plan = indoorRoom()

    expect(plan.scene).toBe(ROOM_SCENE)
    expect(plan.registry).toBe(ROOM_REGISTRY)
    expect(plan).toMatchObject({ warmupFrames: 5, steps: 60 })
    expect(plan.perStep).toBeUndefined()
  })

  it('preloads the URL of every model it draws, each once', () => {
    const { preload } = indoorRoom()
    const sources = new Set(propsOfAll('Model').flatMap(({ src }) => (typeof src === 'string' ? [src] : [])))

    expect(preload).toHaveLength(sources.size)
    for (const src of sources) {
      const url = ROOM_REGISTRY.resolveAsset?.(src)
      // An unknown uri comes back as it went in: nothing would serve it.
      expect(url, src).not.toBe(src)
      expect(preload, src).toContain(url)
    }
  })
})
