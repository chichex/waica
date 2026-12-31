// Writes a PNG of 8 bits per channel from its pixels. The sky of the night forest is saved with it: Chrome does not
// upload a PNG of 16 bits per channel to a WebGPU texture, which `validate_project` warns of (`texture-16-bit`).
import { crc32, deflateSync } from 'node:zlib'

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
/** Bytes of a pixel: red, green and blue. */
const CHANNELS = 3

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typed = new Uint8Array(4 + data.length)
  typed.set(new TextEncoder().encode(type))
  typed.set(data, 4)
  const whole = new Uint8Array(12 + data.length)
  const view = new DataView(whole.buffer)
  view.setUint32(0, data.length)
  whole.set(typed, 4)
  view.setUint32(8 + data.length, crc32(typed))
  return whole
}

function header(width: number, height: number): Uint8Array {
  const data = new Uint8Array(13)
  const view = new DataView(data.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  // 8 bits per channel, color type 2 (RGB), and no interlacing.
  data.set([8, 2, 0, 0, 0], 8)
  return data
}

/** The PNG of an image whose `rgb` has three bytes for each pixel, row by row from the top. */
export function rgbPng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const row = width * CHANNELS
  if (rgb.length !== row * height) throw new Error(`a ${width}x${height} image has ${row * height} bytes; got ${rgb.length}`)
  // Each row starts with its filter: 0, none.
  const rows = new Uint8Array((row + 1) * height)
  for (let y = 0; y < height; y++) rows.set(rgb.subarray(y * row, (y + 1) * row), y * (row + 1) + 1)
  const chunks = [Uint8Array.from(SIGNATURE), chunk('IHDR', header(width, height)), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', new Uint8Array(0))]
  return Buffer.concat(chunks)
}
