import type { SceneEntityJson } from '../scene.js'

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)

function crc32(data: Uint8Array): number {
  let crc = -1
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ -1) >>> 0
}

export function pngChunk(name: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length)
  chunk.set(new TextEncoder().encode(name), 4)
  chunk.set(data, 8)
  view.setUint32(chunk.length - 4, crc32(chunk.subarray(4, -4)))
  return chunk
}

/** Builds a real PNG, with optional raw scanlines and extra chunks for failure cases. */
export async function heightmapPng(options: {
  width: number; height: number; depth?: number; color?: number
  scanlines?: Uint8Array<ArrayBuffer>; chunks?: Uint8Array<ArrayBuffer>[]; interlace?: number
}): Promise<Uint8Array<ArrayBuffer>> {
  const { width, height, depth = 8, color = 0, chunks = [], interlace = 0 } = options
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([depth, color, 0, 0, interlace], 8)
  const scanlines = options.scanlines ?? new Uint8Array(height * (1 + width * depth / 8))
  const compressed = new Blob([scanlines]).stream().pipeThrough(new CompressionStream('deflate'))
  const idat = pngChunk('IDAT', new Uint8Array(await new Response(compressed).arrayBuffer()))
  const parts = [SIGNATURE, pngChunk('IHDR', header), ...chunks, idat, pngChunk('IEND', new Uint8Array())]
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}

export function gray16(rows: readonly (readonly number[])[]): Promise<Uint8Array<ArrayBuffer>> {
  const width = rows[0]?.length ?? 0
  const pitch = width * 2 + 1
  const scanlines = new Uint8Array(rows.length * pitch)
  const view = new DataView(scanlines.buffer)
  rows.forEach((row, y) => row.forEach((sample, x) => view.setUint16(y * pitch + x * 2 + 1, sample)))
  return heightmapPng({ width, height: rows.length, depth: 16, scanlines })
}

export function weightPng({ depth = 8, alpha = false, pixel = [255, 0, 0, 0] }: {
  depth?: 8 | 16; alpha?: boolean; pixel?: readonly number[]
} = {}): Promise<Uint8Array<ArrayBuffer>> {
  const channels = alpha ? 4 : 3
  const row = new Uint8Array(1 + 2 * channels * depth / 8)
  const view = new DataView(row.buffer)
  for (let at = 0; at < 2 * channels; at += 1) {
    const value = pixel[at % channels] ?? 0
    if (depth === 16) view.setUint16(1 + at * 2, value)
    else row[1 + at] = value
  }
  return heightmapPng({ width: 2, height: 2, depth, color: alpha ? 6 : 2, scanlines: Uint8Array.of(...row, ...row) })
}

export const GROUND_FIELDS = { heightmap: 'src/art/hill.png', width: 8, length: 8, maxHeight: 2 }

export function groundEntity(name = 'Ground', props: Record<string, unknown> = {}): SceneEntityJson {
  return { name, components: [{ type: 'Model', props: { ...GROUND_FIELDS, ...props } }] }
}

export function pngResponse(bytes: Uint8Array<ArrayBuffer>): Response {
  return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close() } }))
}

export function heldResponse(): { promise: Promise<Response>; release: (value: Response) => void } {
  let release: (value: Response) => void = () => { throw new Error('no pending response') }
  const promise = new Promise<Response>((resolve) => { release = resolve })
  return { promise, release }
}
