import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'
import { readHeightmapFields } from '../heightmap-fields.js'
import { defined } from '../test-support.js'
import { fitHeightmap } from './heightmap-mesh.js'
import { readHeightmapPng, readWeightMapPng } from './heightmap-png.js'
import { GROUND_FIELDS, gray16, heightmapPng, pngChunk, pngResponse, weightPng } from './test-heightmap.js'

const read = async (bytes: Promise<Uint8Array<ArrayBuffer>> | Uint8Array<ArrayBuffer>) => readHeightmapPng(defined(pngResponse(await bytes).body))
const size = { width: 4, length: 2, maxHeight: 12, texturePeriod: 1 }

async function fittedRow(row: readonly number[]): Promise<number[]> {
  const scanline = [0, ...row]
  const image = await read(heightmapPng({ width: row.length, height: 2, scanlines: Uint8Array.from([...scanline, ...scanline]) }))
  const { geometry, surface } = fitHeightmap(image, size)
  geometry.dispose()
  return row.map((_, index) => defined(surface.vertices[index * 3 + 1]))
}

function longestFlatStretch(heights: readonly number[]): number {
  let longest = 1
  let current = 1
  for (let x = 1; x < heights.length; x += 1) {
    current = heights[x] === heights[x - 1] ? current + 1 : 1
    longest = Math.max(longest, current)
  }
  return longest
}

describe('heightmap PNGs', () => {
  it('reads sRGB luma from RGB, ignoring alpha in RGBA and keeping 16-bit precision', async () => {
    const data = Uint8Array.of(0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255)
    const rgb = await read(heightmapPng({ width: 2, height: 2, color: 2, scanlines: data }))
    expect([...rgb.samples]).toEqual([0.2126, 0.7152, 0.0722, 1].map(Math.fround))
    const rgba = await read(heightmapPng({ width: 2, height: 2, color: 6, scanlines: Uint8Array.of(0, 255, 255, 255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255, 0) }))
    expect([...rgba.samples]).toEqual([1, 0, 0, 1])
    expect([...(await read(gray16([[0, 65535], [32768, 32769]]))).samples]).toEqual([0, 1, 32768 / 65535, 32769 / 65535].map(Math.fround))
  })

  it('reads a palette and reconstructs filtered grayscale rows', async () => {
    const palette = pngChunk('PLTE', Uint8Array.of(0, 0, 0, 255, 255, 255))
    const image = await read(heightmapPng({ width: 3, height: 2, color: 3, chunks: [palette], scanlines: Uint8Array.of(1, 0, 1, 255, 4, 1, 255, 1) }))
    expect([...image.samples]).toEqual([0, 1, 0, 1, 0, 1])
  })

  it.each([[514, 2], [2, 514], [2, 1], [1, 2]])('rejects an invalid %i by %i header', async (width, height) => {
    await expect(read(heightmapPng({ width, height }))).rejects.toThrow('2 to 513 samples')
  })

  it('cancels a compressed payload when it exceeds the scanline size, without waiting for the stream to end', async () => {
    const bomb = await heightmapPng({ width: 2, height: 2, scanlines: new Uint8Array(2_000_000) })
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bomb) }, cancel })
    await expect(readHeightmapPng(stream)).rejects.toThrow('past its declared scanline size')
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('is ready at the declared scanline size even when a complete PNG response stays open', async () => {
    const png = await heightmapPng({ width: 2, height: 2 })
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(png) }, cancel })
    const image = await readHeightmapPng(stream)
    expect([...image.samples]).toEqual([0, 0, 0, 0])
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})

const readWeights = (bytes: Uint8Array<ArrayBuffer>) => readWeightMapPng(defined(pngResponse(bytes).body))

describe('weight map PNGs', () => {
  it.each([false, true])('takes linear 16-bit RGB samples without reading alpha (RGBA: %s)', async (alpha) => {
    const image = await readWeights(await weightPng({ depth: 16, alpha, pixel: [1, 32769, 65535, 0] }))
    expect([...image.rgb]).toEqual(Array.from({ length: 4 }, () => [1, 32769, 65535]).flat().map((sample) => Math.fround(sample / 65535)))
  })

  it('verifies IEND including its CRC but does not wait for the transport to close', async () => {
    const png = await weightPng()
    const cancel = vi.fn()
    const open = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(png) }, cancel })
    await expect(readWeightMapPng(open)).resolves.toMatchObject({ width: 2, height: 2 })
    expect(cancel).toHaveBeenCalledTimes(1)
    await expect(readWeights(png.slice(0, -12))).rejects.toThrow('invalid or truncated PNG')
    png[png.length - 1] = defined(png.at(-1)) ^ 1
    await expect(readWeights(png)).rejects.toThrow('invalid or truncated PNG')
  })

  it('requires exactly the declared scanline size and a valid zlib terminator', async () => {
    const header = { width: 2, height: 2, color: 2 }
    await expect(readWeights(await heightmapPng({ ...header, scanlines: new Uint8Array(15) }))).rejects.toThrow('past its declared scanline size')
    const png = await weightPng()
    const compressed = png.slice(41, -16)
    compressed[compressed.length - 1] = defined(compressed.at(-1)) ^ 1
    const corrupt = Uint8Array.of(...png.slice(0, 33), ...pngChunk('IDAT', compressed), ...png.slice(-12))
    await expect(readWeights(corrupt)).rejects.toThrow('invalid or truncated PNG')
  })

  it('accepts a 1024-sample axis and bounds dimensions and total PNG bytes independently', async () => {
    const header = { width: 1024, height: 2, color: 2 }
    const png = await heightmapPng({ ...header, scanlines: new Uint8Array(2 * (1 + 1024 * 3)) })
    await expect(readWeights(png)).resolves.toMatchObject({ width: 1024 })
    await expect(readWeights(await heightmapPng({ ...header, width: 1025 }))).rejects.toThrow('2 to 1024 samples')
    const oversizedChunk = Uint8Array.of(...png.subarray(0, 33), 1, 0, 0, 0, 116, 69, 88, 116)
    await expect(readWeights(oversizedChunk)).rejects.toThrow('16 MiB limit')
  })
})

describe('PNG format checks', () => {
  it('rejects corruption, animation and unsupported interlacing', async () => {
    const header = { width: 2, height: 2 }
    const damaged = await heightmapPng(header)
    const ihdrCrc = 8 + 8 + 13 // signature, chunk header, IHDR data
    damaged[ihdrCrc] = defined(damaged[ihdrCrc]) ^ 1
    await expect(read(damaged)).rejects.toThrow('invalid or truncated PNG')
    await expect(read(heightmapPng({ ...header, chunks: [pngChunk('acTL', new Uint8Array(8))] }))).rejects.toThrow('animated')
    await expect(read(heightmapPng({ ...header, interlace: 1 }))).rejects.toThrow('non-interlaced')
  })
})

describe('fitting a heightmap to the world', () => {
  it('centres a rectangular image and uses one diagonal for the surface between samples', async () => {
    const image = await read(gray16([[0, 0, 0], [0, 65535, 0]]))
    const { surface, geometry } = fitHeightmap(image, size)
    expect(surface.bounds.min.toArray()).toEqual([-2, 0, -1])
    expect(surface.bounds.max.toArray()).toEqual([2, 12, 1])
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial())
    const height = (x: number, z: number) => new THREE.Raycaster(new THREE.Vector3(x, 20, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0]?.point.y
    expect(height(-1.5, -0.5)).toBeCloseTo(0)
    expect(height(-0.5, 0.5)).toBeCloseTo(6)
    expect(height(0.5, 0)).toBeCloseTo(6)
    geometry.dispose()
    mesh.material.dispose()
  })

  it('shortens the longest flats on a soft 8-bit ramp without ever descending', async () => {
    const row = Array.from({ length: 257 }, (_, x) => Math.floor(x / 4))
    const heights = await fittedRow(row)
    for (let x = 1; x < heights.length; x += 1) expect(heights[x]).toBeGreaterThanOrEqual(defined(heights[x - 1]))
    expect(longestFlatStretch(heights)).toBeLessThan(longestFlatStretch(row))
  })

  it('softens an 8-bit cliff by one sample, preserving black and white away from it', async () => {
    expect(await fittedRow([0, 0, 0, 255, 255, 255])).toEqual([0, 0, 4, 8, 12, 12])
  })

  it('preserves relief in the smallest 8-bit heightmap', async () => {
    expect(await fittedRow([0, 255])).toEqual([4, 8])
  })

  it('does not truncate indices past 65535', async () => {
    const { geometry, surface } = fitHeightmap(await read(heightmapPng({ width: 257, height: 257 })), size)
    expect(surface.indices.at(-1)).toBe(257 ** 2 - 1)
    expect(geometry.index?.array).toBe(surface.indices)
    geometry.dispose()
  })
})

describe('heightmap authoring fields', () => {
  it.each([
    { width: 0 }, { length: -1 }, { width: 1e38 }, { length: 1e-40 }, { maxHeight: -1 },
    { maxHeight: Number.POSITIVE_INFINITY }, { color: '#red' }, { texture: 3 }, { texture: 'foo.png', color: 0 },
    { texturePeriod: 0 }, { texturePeriod: -1 }, { texturePeriod: 1e-40 }, { texturePeriod: 1e100 },
    { width: 0.0009999999999999998 }, { length: 0.0009999999999999998 },
    { width: 1_000_000.0000000001 }, { length: 1_000_000.0000000001 }, { maxHeight: 1_000_000.0000000001 },
  ])('rejects %j without falling back silently', (props) => {
    expect(readHeightmapFields({ ...GROUND_FIELDS, ...props }).problem).not.toBeNull()
  })

  it.each([0.001, 1_000_000])('accepts width and length of %s and the highest elevation', (side) => {
    const props = { ...GROUND_FIELDS, width: side, length: side, maxHeight: 1_000_000 }
    expect(readHeightmapFields(props).fields).toMatchObject(props)
  })

  it.each([
    { layers: null }, { layers: [null] }, { layers: [{}] }, { layers: Array.from({ length: 4 }, () => ({ color: 0 })) },
    { weightMap: 'paint.png', layers: [] }, { layers: [{ color: 0 }] },
    { weightMap: 'paint.png', layers: [{ color: 0, rule: { heightAbove: 1 } }] },
    { weightMap: '../paint.png', layers: [{ color: 0 }] }, { weightMap: 'paint.png?secret', layers: [{ color: 0 }] },
    { weightMap: 'paint.png', layers: [{ color: 0, texture: 'rock.png' }] },
    { weightMap: 'paint.png', layers: [{ texture: 'rock.png', texturePeriod: 0 }] },
    { layers: [{ texture: 'rock.png', rule: { heightAbove: Infinity } }] },
    { layers: [{ color: '#red', rule: { slopeAbove: 0 } }] },
    { layers: [{ color: 0, rule: { slopeAbove: 91 } }] },
    { layers: [{ color: 0, rule: { slopeAbove: 50, heightAbove: 1 } }] },
  ])('rejects malformed groundMaterials %j', (groundMaterials) => {
    expect(readHeightmapFields({ ...GROUND_FIELDS, groundMaterials }).problem).toContain('groundMaterials')
  })

  it('resolves authored rules and keeps the base and layer periods independent', () => {
    const groundMaterials = { layers: [{ color: '#123456', rule: { heightAbove: 1 } }, { texture: 'rock.png', texturePeriod: 3, rule: { slopeAbove: 45 } }] }
    expect(readHeightmapFields({ ...GROUND_FIELDS, texturePeriod: 2, groundMaterials }).fields).toMatchObject({
      texturePeriod: 2, groundMaterials: { source: 'rules', layers: [{ color: 0x123456, texturePeriod: 1, rule: { heightAbove: 1 } }, { texture: 'rock.png', texturePeriod: 3, rule: { slopeAbove: 45 } }] },
    })
  })

  it('allows zero elevation and defaults to white with a period of one', () => {
    expect(readHeightmapFields({ ...GROUND_FIELDS, maxHeight: 0 })).toEqual({
      fields: { ...GROUND_FIELDS, maxHeight: 0, color: 0xffffff, texture: '', texturePeriod: 1 }, problem: null,
    })
  })
})
