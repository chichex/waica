import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { MOON_AT, SKY_SIZE, nightSkyPixels, skyPixel } from './night-sky.ts'
import { rgbPng } from './png-writer.ts'

/** What a PNG written by `rgbPng` says of itself, and its pixels: one chunk of data, and rows with no filter. */
function readPng(png: Uint8Array): { width: number; height: number; bits: number; colorType: number; rgb: Uint8Array } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const [width, height] = [view.getUint32(16), view.getUint32(20)]
  // After the signature (8 bytes) and the header chunk (25): the length of the data, its name, and the data.
  const rows = inflateSync(png.subarray(41, 41 + view.getUint32(33)))
  const rgb = new Uint8Array(width * height * 3)
  for (let y = 0; y < height; y++) rgb.set(rows.subarray(y * (width * 3 + 1) + 1, (y + 1) * (width * 3 + 1)), y * width * 3)
  return { width, height, bits: png[24] ?? 0, colorType: png[25] ?? 0, rgb }
}

const brightness = (rgb: Uint8Array, { x, y }: { x: number; y: number }): number => {
  const pixel = (Math.floor(y) * SKY_SIZE.width + Math.floor(x)) * 3
  return ((rgb[pixel] ?? 0) + (rgb[pixel + 1] ?? 0) + (rgb[pixel + 2] ?? 0)) / 3
}

describe('a PNG written from its pixels', () => {
  it('has 8 bits per channel and gives back the pixels it was written from', () => {
    const rgb = Uint8Array.from({ length: 4 * 2 * 3 }, (_, at) => at * 10)
    expect(readPng(rgbPng(4, 2, rgb))).toEqual({ width: 4, height: 2, bits: 8, colorType: 2, rgb })
  })

  it('refuses pixels that are not those of its size', () => {
    expect(() => rgbPng(4, 2, new Uint8Array(5))).toThrow('a 4x2 image has 24 bytes; got 5')
  })
})

const committed = (): Buffer => readFileSync(new URL('../night-forest/src/art/night-sky.png', import.meta.url))

describe('the sky of the night forest', () => {
  const pixels = nightSkyPixels()

  it('is committed as the script writes it (pnpm --filter @waica/bench forest-art)', () => {
    const onDisk = readPng(committed())
    expect({ ...onDisk, rgb: null }).toEqual({ ...SKY_SIZE, bits: 8, colorType: 2, rgb: null })
    // A tolerance, not equality: another Node may round the last digit of a sine its own way.
    const farthest = onDisk.rgb.reduce((most, value, at) => Math.max(most, Math.abs(value - (pixels[at] ?? Infinity))), 0)
    expect(farthest).toBeLessThanOrEqual(1)
  })

  it('stays light, as an image that the benchmark loads before its first frame', () => {
    // The file and not a new one: packing 25 MB of pixels again takes a loaded machine longer than a test may.
    expect(committed().byteLength).toBeLessThan(600_000)
  })

  it('has its moon where the light of the Moon comes from, and nothing under the horizon', () => {
    expect(brightness(pixels, skyPixel(MOON_AT))).toBeGreaterThan(220)
    expect(brightness(pixels, skyPixel([-MOON_AT[0], MOON_AT[1], -MOON_AT[2]]))).toBeLessThan(60)
    const below = pixels.subarray((SKY_SIZE.height / 2 + 1) * SKY_SIZE.width * 3)
    expect(Math.max(...new Set(below))).toBeLessThan(20)
  })

  it('has stars all around, darker towards the top where there is nothing', () => {
    const lit = (from: number, to: number): number => {
      let stars = 0
      for (let x = from; x < to; x++) for (let y = 0; y < SKY_SIZE.height / 2; y++) if (brightness(pixels, { x, y }) > 90) stars++
      return stars
    }
    const quarter = SKY_SIZE.width / 4
    for (const side of [0, 1, 2, 3]) expect(lit(side * quarter, (side + 1) * quarter)).toBeGreaterThan(300)
    expect(brightness(pixels, { x: 10, y: 0 })).toBeLessThan(brightness(pixels, { x: 10, y: SKY_SIZE.height / 2 - 1 }))
  })
})
