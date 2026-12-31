import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { roomArt } from './generate-room-art.ts'
import { flippedTriangles, loadMeshes, makeup, meshNumbers } from './test-glb.ts'

const ART = [...roomArt()]

describe('the art of the indoor room (issue #435)', () => {
  it('is wood that is not metallic, and metal that is', async () => {
    const materials: Record<string, [string, number][]> = {}
    for (const [file, bytes] of ART) {
      materials[file] = (await loadMeshes(bytes)).map(({ material }) => [material.name, material.metalness])
    }

    expect(materials).toEqual({
      'barrel.glb': [['oak', 0], ['iron', 1]],
      'table.glb': [['oak', 0]],
      'urn.glb': [['brass', 1]],
    })
  })

  it.each(ART)('%s faces outwards and stays light', async (_file, bytes) => {
    for (const mesh of await loadMeshes(bytes)) expect(flippedTriangles(mesh.geometry)).toBe(0)
    expect(bytes.byteLength).toBeLessThan(160_000)
  })

  it.each(ART)('%s is committed as the script writes it (pnpm --filter @waica/bench room-art)', async (file, bytes) => {
    const committed = readFileSync(new URL(`../indoor-room/src/art/${file}`, import.meta.url))
    const written = await meshNumbers(bytes)
    // A tolerance, not equality: another Node may round the last digit of a sine its own way.
    const farthest = (await meshNumbers(committed)).reduce((most, value, at) => Math.max(most, Math.abs(value - (written[at] ?? Infinity))), 0)

    expect(makeup(committed)).toEqual(makeup(bytes))
    expect(farthest).toBeLessThan(1e-5)
  })
})
