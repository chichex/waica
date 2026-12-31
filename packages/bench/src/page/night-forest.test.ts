import { readFileSync } from 'node:fs'
import { AssetLoader } from '@waica/engine'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FOREST_REGISTRY, FOREST_SCENE } from '../../night-forest/src/forest.ts'
import { OLD_TREE_FULL, oldTreeGlb } from '../forest-art.ts'
import { forestArt } from '../generate-forest.ts'
import { nightForest } from './night-forest.ts'
import { modelsAsDrawn, modelTriangles, propsOfAll as propsIn, readModel, timesDrawn } from './test-scene-triangles.ts'

const PROJECT = new URL('../../night-forest/', import.meta.url)
const OLD_TREE = 'src/art/old-tree.glb'
const fullOldTree = oldTreeGlb(OLD_TREE_FULL)

const propsOfAll = (type: string) => propsIn(FOREST_SCENE, type)
const art = forestArt()
/** The glb the scene draws for a src: the old tree is the full one, not its file. */
const drawnModel = (src: string): Uint8Array => (src === OLD_TREE ? fullOldTree : (art.get(src.slice('src/art/'.length)) ?? readModel(src, PROJECT)))

afterEach(() => { vi.unstubAllGlobals() })

describe('the outdoor reference scene (issue #475)', () => {
  it('draws about 2,600,000 triangles, about 634,000 of them grass', () => {
    const models = propsOfAll('Model')
    const total = modelTriangles(models, drawnModel)
    const grass = modelTriangles(models.filter(({ src }) => src === 'src/art/grass.glb'), drawnModel)

    expect(total).toBeGreaterThan(2_600_000 * 0.95)
    expect(total).toBeLessThan(2_600_000 * 1.05)
    expect(grass).toBeGreaterThan(634_000 * 0.95)
    expect(grass).toBeLessThan(634_000 * 1.05)
  })

  it('repeats its light pieces as copies, one entity for each piece, and draws its six old trees one by one (issue #482)', () => {
    const drawn = (src: string): number[] => propsOfAll('Model').filter((props) => props.src === src).map(timesDrawn)

    expect(drawn('src/art/tree.glb')).toEqual([113])
    expect(drawn('src/art/rock.glb')).toEqual([70])
    expect(drawn('src/art/grass.glb')).toEqual([132])
    expect(drawn(OLD_TREE)).toEqual([1, 1, 1, 1, 1, 1])
  })

  it('is lit by a moon and eleven lanterns, and only the moon and one lantern cast shadows', () => {
    // A light casts a shadow unless it says `false`.
    const casting = (type: string) => propsOfAll(type).filter(({ castShadows }) => castShadows !== false)

    expect(propsOfAll('Sun')).toHaveLength(1)
    expect(propsOfAll('PointLight')).toHaveLength(11)
    expect(propsOfAll('SpotLight')).toEqual([])
    expect(casting('Sun')).toHaveLength(1)
    expect(casting('PointLight')).toHaveLength(1)
    // The Sun does not count for the limit (ADR 0067).
    expect(FOREST_SCENE.render?.shadows?.maxLights).toBe(1)
  })

  it('is dark where no light reaches', () => {
    // Without it, the Ambient Light of a 3D scene is full white.
    expect(FOREST_SCENE.render?.lighting?.ambient?.intensity).toBeLessThanOrEqual(0.3)
  })

  it('has one animated character, seen by a fixed camera', () => {
    expect(propsOfAll('Animator')).toEqual([{ initialClip: 'Idle' }])
    expect(FOREST_SCENE.camera?.kind).toBe('perspective')
    expect(FOREST_SCENE.camera?.follow).toBeUndefined()
  })
})

describe('what the scene draws from its camera (issue #487)', () => {
  const [x, y, z = 0] = FOREST_SCENE.camera?.position ?? [0, 0]
  const models = modelsAsDrawn(FOREST_SCENE.entities, [x, y, z])

  it('is the lighter version of its old trees and of nearly all of its pines and its grass', () => {
    const drawn = (piece: string): number[] => [`src/art/${piece}.glb`, `src/art/${piece}-far.glb`].map((file) => models.filter(({ src }) => src === file).length)
    expect([drawn('old-tree'), drawn('tree'), drawn('grass')]).toEqual([[0, 6], [1, 112], [16, 116]])
  })

  it('has less than a quarter of the triangles it would have without them, as the README says', () => {
    const total = modelTriangles(models, drawnModel)
    expect(total).toBe(618_558)
    expect(total).toBeLessThan(modelTriangles(propsOfAll('Model'), drawnModel) / 4)
    expect(readFileSync(new URL('../../README.md', import.meta.url), 'utf8')).toContain('618,558 triangles')
  })
})

describe('the art the scene loads', () => {
  it('has the full old tree in place of its light file, built once', async () => {
    const url = FOREST_REGISTRY.resolveAsset?.(OLD_TREE) ?? ''
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())

    expect(url).toMatch(/^blob:/)
    expect(FOREST_REGISTRY.resolveAsset?.(OLD_TREE)).toBe(url)
    expect(Buffer.compare(bytes, fullOldTree)).toBe(0)
    expect(readModel(OLD_TREE, PROJECT).byteLength).toBeLessThan(bytes.byteLength / 10)
  })

  it("comes through the engine's own model loader, from a URL with no extension", async () => {
    // three reports the progress of a load with it, and Node has none.
    vi.stubGlobal('ProgressEvent', Event)
    const { root, settled } = new AssetLoader().model(FOREST_REGISTRY.resolveAsset?.(OLD_TREE) ?? '')

    expect(await settled).toBe('loaded')
    const meshes: string[] = []
    root.traverse((object) => { if ('isMesh' in object) meshes.push(object.type) })
    expect(meshes).toEqual(['Mesh', 'Mesh'])
  })

  it('has a URL for every model', () => {
    const files = (props: Record<string, unknown>): unknown[] => [props.src, ...(Array.isArray(props.lighter) ? props.lighter.map((version: { src: string }) => version.src) : [])]
    const sources = new Set(propsOfAll('Model').flatMap(files).filter((src) => typeof src === 'string'))

    expect(sources.size).toBe(9)
    // An unknown uri comes back as it went in: nothing would serve it.
    for (const src of sources) expect(FOREST_REGISTRY.resolveAsset?.(src), src).not.toBe(src)
  })
})

describe('the night-forest scenario', () => {
  it("measures the Project's own scene and registry, whole, for a few frames", () => {
    const plan = nightForest()

    expect(plan.scene).toBe(FOREST_SCENE)
    expect(plan.registry).toBe(FOREST_REGISTRY)
    expect(plan).toMatchObject({ warmupFrames: 1, steps: 8, preload: [] })
    expect(plan.perStep).toBeUndefined()
  })
})
