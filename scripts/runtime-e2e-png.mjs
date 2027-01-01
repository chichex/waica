// The images the browser e2e writes into the Projects it generates.
import { crc32, deflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

/** A `width` by `height` RGB PNG whose columns have each the color `colorAt(x)` gives, as [r, g, b] bytes. */
export function columnsPng(size, colorAt) {
  return rgbPng(size, colorAt)
}

export function rgbPng({ width, height }, colorAt) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // Eight bits per channel, truecolor.
  header.set([8, 2], 8)
  const rows = Array.from({ length: height }, (_, y) => Buffer.concat([
    Buffer.from([0]), ...Array.from({ length: width }, (_, x) => Buffer.from(colorAt(x, y))),
  ]))
  const pixels = deflateSync(Buffer.concat(rows))
  return Buffer.concat([SIGNATURE, pngChunk('IHDR', header), pngChunk('IDAT', pixels), pngChunk('IEND', Buffer.alloc(0))])
}
