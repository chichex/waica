import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OLD_TREE_FAR, OLD_TREE_FULL, grassFarGlb, grassGlb, oldTreeGlb, treeFarGlb, treeGlb } from './forest-art.ts'
import { LIGHTER, WIND, forestArt, forestScene, sceneText } from './generate-forest.ts'
import { flippedTriangles, loadMeshes, makeup, meshNumbers } from './test-glb.ts'
import { compareSilhouettes, silhouette } from './test-silhouette.ts'

const ART = [...forestArt()]
/** The far old tree is the one file of over 300 kB: its 28,224 leaves share no corner. */
const mostBytes = (file: string): number => (file === 'old-tree-far.glb' ? 2_500_000 : 300_000)
const committed = (file: string): Buffer => readFileSync(new URL(`../night-forest/src/${file}`, import.meta.url))

describe('the art of the night forest (issue #475)', () => {
  it.each(ART)('%s faces outwards and stays light', async (file, bytes) => {
    for (const mesh of await loadMeshes(bytes)) expect(flippedTriangles(mesh.geometry)).toBe(0)
    expect(bytes.byteLength).toBeLessThan(mostBytes(file))
  })

  it.each(ART)('%s is committed as the script writes it (pnpm --filter @waica/bench forest-art)', async (file, bytes) => {
    const onDisk = committed(`art/${file}`)
    const written = await meshNumbers(bytes)
    // A tolerance, not equality: another Node may round the last digit of a sine its own way.
    const farthest = (await meshNumbers(onDisk)).reduce((most, value, at) => Math.max(most, Math.abs(value - (written[at] ?? Infinity))), 0)

    expect(makeup(onDisk)).toEqual(makeup(bytes))
    expect(farthest).toBeLessThan(1e-5)
  })

  it('has an old tree of about 165,000 triangles at full detail, with 32-bit indices only where 16 are too few', async () => {
    const [bark, leaves, ...others] = await loadMeshes(oldTreeGlb(OLD_TREE_FULL))
    const triangles = [bark, leaves].map((mesh) => (mesh?.geometry.getIndex()?.count ?? 0) / 3)

    expect(others).toEqual([])
    expect(triangles).toEqual([47_360, 117_600])
    expect(bark?.geometry.getIndex()?.array).toBeInstanceOf(Uint16Array)
    expect(leaves?.geometry.getIndex()?.array).toBeInstanceOf(Uint32Array)
    for (const mesh of [bark, leaves]) expect(mesh && flippedTriangles(mesh.geometry)).toBe(0)
  })
})

describe('the lighter versions of the pieces of the forest (issue #487)', () => {
  const pieces = [
    { name: 'old tree', full: oldTreeGlb(OLD_TREE_FULL), far: oldTreeGlb(OLD_TREE_FAR), triangles: 30_592, from: LIGHTER.oldTree.from },
    { name: 'pine', full: treeGlb(), far: treeFarGlb(), triangles: 906, from: LIGHTER.pine.from },
    { name: 'grass', full: grassGlb(), far: grassFarGlb(), triangles: 1_600, from: LIGHTER.grass.from },
  ]

  it.each(pieces)('the $name has $triangles triangles', async ({ far, triangles }) => {
    const counts = (await loadMeshes(far)).map(({ geometry }) => (geometry.getIndex()?.count ?? 0) / 3)
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(triangles)
  })

  it.each(pieces)('the $name keeps its shape at $from units from the camera, where it takes over', async ({ full, far, from }) => {
    const { area, moved } = compareSilhouettes(await silhouette(full, from), await silhouette(far, from))
    expect(Math.abs(area - 1)).toBeLessThan(0.05)
    // Of the picture of the piece, how much is in another square of 8 x 8 pixels.
    expect(moved).toBeLessThan(0.1)
  })
})

describe('the wind of the forest (issue #490)', () => {
  const pieces = [
    { name: 'old tree', files: ['old-tree.glb', 'old-tree-far.glb'], wind: WIND.oldTree, still: ['bark'] },
    { name: 'pine', files: ['tree.glb', 'tree-far.glb'], wind: WIND.pine, still: ['bark'] },
    { name: 'grass', files: ['grass.glb', 'grass-far.glb'], wind: WIND.grass, still: [] },
  ]

  it.each(pieces)('moves the $name by materials that each of its files has, and leaves only its bark', async ({ files, wind, still }) => {
    for (const file of files) {
      const meshes = await loadMeshes(new Map(ART).get(file) ?? new Uint8Array())
      expect(meshes.map(({ material }) => material.name), file).toEqual([...still, ...wind.windMaterials])
    }
  })
})

describe('the scene of the night forest', () => {
  it('is committed as the script writes it (pnpm --filter @waica/bench forest-art)', () => {
    const scene = forestScene()
    expect(scene.render?.shadows?.filter).toBe('fast')
    expect(committed('scenes/main.scene.json').toString('utf8')).toBe(sceneText(scene))
  })
})

describe('matte materials in the night forest (issue #502)', () => {
  it('marks ground, posts, trees, rocks and grass as matte while keeping torch and knight standard', () => {
    const byName = new Map(forestScene().entities.map((entity) => [entity.name, entity]))
    const isMatte = (name: string) => byName.get(name)?.components?.find((c) => c.type === 'Model')?.props?.matte
    for (const name of ['Ground', 'Lantern 1 Post', 'Old Tree 1', 'Pines', 'Rocks', 'Grass']) {
      expect(isMatte(name), name).toBe(true)
    }
    for (const name of ['Lantern 1', 'Knight']) {
      expect(isMatte(name), name).toBeUndefined()
    }
  })
})
