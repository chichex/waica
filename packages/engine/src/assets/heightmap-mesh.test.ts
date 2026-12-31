import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'
import { readHeightmapFields } from '../heightmap-fields.js'
import { defined } from '../test-support.js'
import { fitHeightmap } from './heightmap-mesh.js'
import { readHeightmapPng } from './heightmap-png.js'
import { GROUND_FIELDS, gray16, heightmapPng, pngChunk, pngResponse } from './test-heightmap.js'

const read = async (bytes: Promise<Uint8Array<ArrayBuffer>> | Uint8Array<ArrayBuffer>) => readHeightmapPng(defined(pngResponse(await bytes).body))
const size = { width: 4, length: 2, maxHeight: 12, texturePeriod: 1 }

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

  it('rejects corruption, animation and unsupported interlacing', async () => {
    const header = { width: 2, height: 2 }
    const damaged = await heightmapPng(header)
    damaged[damaged.length - 1] = (damaged.at(-1) ?? 0) ^ 1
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

  it('softens a quantized 8-bit ramp in one pass without changing flat black and white areas', async () => {
    const row = [0, 0, 0, 120, 120, 122, 122, 124, 124, 255, 255, 255]
    const scanline = [0, ...row]
    const image = await read(heightmapPng({ width: row.length, height: 2, scanlines: Uint8Array.from([...scanline, ...scanline]) }))
    const { geometry, surface } = fitHeightmap(image, size)
    const heights = row.map((_, index) => surface.vertices[index * 3 + 1] ?? -1)
    expect(heights.slice(0, 2)).toEqual([0, 0])
    expect(heights.slice(-2)).toEqual([12, 12])
    for (let x = 3; x <= 9; x += 1) expect(heights[x]).toBeGreaterThan(defined(heights[x - 1]))
    geometry.dispose()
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
  ])('rejects %j without falling back silently', (props) => {
    expect(readHeightmapFields({ ...GROUND_FIELDS, ...props }).problem).not.toBeNull()
  })

  it('allows zero elevation and defaults to white with a period of one', () => {
    expect(readHeightmapFields({ ...GROUND_FIELDS, maxHeight: 0 })).toEqual({
      fields: { ...GROUND_FIELDS, maxHeight: 0, color: 0xffffff, texture: '', texturePeriod: 1 }, problem: null,
    })
  })
})
