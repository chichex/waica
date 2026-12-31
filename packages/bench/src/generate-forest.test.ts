import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OLD_TREE_FULL, oldTreeGlb } from './forest-art.ts'
import { forestArt, forestScene, sceneText } from './generate-forest.ts'
import { flippedTriangles, loadMeshes, makeup, meshNumbers } from './test-glb.ts'

const ART = [...forestArt()]
const committed = (file: string): Buffer => readFileSync(new URL(`../night-forest/src/${file}`, import.meta.url))

describe('the art of the night forest (issue #475)', () => {
  it.each(ART)('%s faces outwards and stays light', async (_file, bytes) => {
    for (const mesh of await loadMeshes(bytes)) expect(flippedTriangles(mesh.geometry)).toBe(0)
    expect(bytes.byteLength).toBeLessThan(300_000)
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

describe('the scene of the night forest', () => {
  it('is committed as the script writes it (pnpm --filter @waica/bench forest-art)', () => {
    expect(committed('scenes/main.scene.json').toString('utf8')).toBe(sceneText(forestScene()))
  })
})
