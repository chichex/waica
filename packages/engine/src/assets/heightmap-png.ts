/** A PNG's samples in image order, from top to bottom, normalized without rescaling its contrast. */
export interface HeightmapImage {
  readonly width: number
  readonly height: number
  readonly depth: 8 | 16
  readonly samples: Float32Array
}

export const MAX_HEIGHTMAP_SAMPLES = 513
export const MAX_WEIGHT_MAP_SAMPLES = 1024
const MAX_WEIGHT_MAP_BYTES = 16 * 1024 * 1024

/** Linear RGB weights, in row order, regardless of PNG color profiles or alpha. */
export interface WeightMapImage {
  readonly width: number
  readonly height: number
  readonly rgb: Float32Array
}

/** Safe to report to an author: never contains data from the image or its transport. */
export class HeightmapPngError extends Error {}

const invalid = (): HeightmapPngError => new HeightmapPngError('invalid or truncated PNG')
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

/** Bytes through the bit depth in the PNG's IHDR. For texture advice, not PNG validation. */
export const PNG_BIT_DEPTH_BYTES = 25

export function isSixteenBitPngHeader(bytes: Uint8Array): boolean {
  return bytes[PNG_BIT_DEPTH_BYTES - 1] === 16 && SIGNATURE.every((byte, index) => bytes[index] === byte)
}

const CHANNELS = new Map([[0, 1], [2, 3], [3, 1], [6, 4]])
const word = (bytes: Uint8Array, at = 0): number => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at)
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  for (let bit = 0; bit < 8; bit += 1) index = (index >>> 1) ^ (index & 1 ? 0xedb88320 : 0)
  return index
})

function crcOf(bytes: Uint8Array, crc = -1): number {
  for (const byte of bytes) crc = (crc >>> 8) ^ (crcTable[(crc ^ byte) & 255] ?? 0)
  return crc
}

/** Read only the next piece, retaining at most one chunk from the transport. */
class PngBytes {
  private chunk: Uint8Array = new Uint8Array()
  private at = 0

  constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>, private remaining = Infinity) {}

  private checkBudget(length: number): void {
    if (length > this.remaining) throw new HeightmapPngError('weight map PNG exceeds the 16 MiB limit')
  }

  async take(length: number): Promise<Uint8Array<ArrayBuffer>> {
    this.checkBudget(length)
    this.remaining -= length
    const bytes = new Uint8Array(length)
    let read = 0
    while (read < length) {
      if (this.at === this.chunk.length) {
        const next = await this.reader.read()
        if (next.done) throw invalid()
        this.chunk = next.value
        this.at = 0
      }
      const part = this.chunk.subarray(this.at, this.at + length - read)
      bytes.set(part, read)
      this.at += part.length
      read += part.length
    }
    return bytes
  }

  async header(): Promise<Chunk> {
    const bytes = await this.take(8)
    const type = bytes.subarray(4)
    const name = String.fromCharCode(...type)
    const length = word(bytes)
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(name) || length > 0x7fffffff) throw invalid()
    this.checkBudget(length + 4)
    return { name, length, crc: crcOf(type) }
  }

  async checked({ length, crc }: Chunk): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = await this.take(length)
    if (((crcOf(bytes, crc) ^ -1) >>> 0) !== word(await this.take(4))) throw invalid()
    return bytes
  }

  async *payload({ name, length, crc }: Chunk): AsyncGenerator<Uint8Array<ArrayBuffer>> {
    // Keep compressed writes small as well: a single write can produce many output chunks.
    const block = name === 'IDAT' ? 512 : 16_384
    for (let left = length; left > 0;) {
      const piece = await this.take(Math.min(left, block))
      left -= piece.length
      crc = crcOf(piece, crc)
      yield piece
    }
    if (((crc ^ -1) >>> 0) !== word(await this.take(4))) throw invalid()
  }

  async skip(chunk: Chunk): Promise<void> {
    const pieces = this.payload(chunk)
    while (!(await pieces.next()).done) { /* Skip metadata, even compressed text and profiles. */ }
  }
}

interface Chunk {
  name: string
  length: number
  crc: number
}

interface Header {
  width: number
  height: number
  depth: 8 | 16
  color: number
  stride: number
}

async function readHeader(file: PngBytes, weights: boolean): Promise<Header> {
  if (!(await file.take(8)).every((byte, at) => byte === SIGNATURE[at])) throw new HeightmapPngError('expected a PNG image')
  const chunk = await file.header()
  if (chunk.name !== 'IHDR' || chunk.length !== 13) throw invalid()
  const bytes = await file.checked(chunk)
  const limit = weights ? MAX_WEIGHT_MAP_SAMPLES : MAX_HEIGHTMAP_SAMPLES
  return { width: sampleCount(word(bytes), limit), height: sampleCount(word(bytes, 4), limit), ...imageFormat(bytes, weights) }
}

function sampleCount(side: number, limit: number): number {
  if (side >= 2 && side <= limit) return side
  throw new HeightmapPngError(`both image axes must have 2 to ${limit} samples`)
}

function weightFormat(bytes: Uint8Array): void {
  const color = bytes[9]
  if (color === 3) throw new HeightmapPngError('indexed weight map PNGs are not supported; export a non-indexed RGB or RGBA PNG')
  if ((color !== 2 && color !== 6) || ![8, 16].some((depth) => depth === bytes[8]) || bytes[12] !== 0) {
    throw new HeightmapPngError('expected a non-interlaced 8- or 16-bit RGB or RGBA weight map PNG')
  }
}

function imageFormat(bytes: Uint8Array, weights: boolean): Omit<Header, 'width' | 'height'> {
  if (weights) weightFormat(bytes)
  const depth = bytes[8]
  const color = bytes[9] ?? -1
  const channels = CHANNELS.get(color)
  const supportedDepth = depth === 8 || (depth === 16 && color !== 3)
  if (!channels || !supportedDepth || !bytes.subarray(10).every((flag) => flag === 0)) {
    throw new HeightmapPngError('expected a non-interlaced 8- or 16-bit grayscale, RGB or RGBA PNG, or an 8-bit palette PNG')
  }
  return { depth, color, stride: channels * depth / 8 }
}

interface Palette {
  colors?: Uint8Array
}

/** Stream only IDAT through zlib; ancillary chunks are checked, never interpreted or decompressed. */
async function* imageData(file: PngBytes, header: Header, palette: Palette): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  let idat = false
  let afterIdat = false
  for (;;) {
    const chunk = await file.header()
    if (chunk.name === 'IDAT') {
      if (afterIdat) throw invalid()
      requirePalette(header, palette)
      idat = true
      yield* file.payload(chunk)
      continue
    }
    if (chunk.name === 'IEND') {
      if (!idat || chunk.length !== 0) throw invalid()
      await file.checked(chunk)
      return
    }
    await readAuxiliary(file, chunk, { palette, allowed: !idat && header.color !== 0 })
    afterIdat = idat
  }
}

function requirePalette({ color }: Header, { colors }: Palette): void {
  if (color === 3 && !colors) throw invalid()
}

async function readAuxiliary(file: PngBytes, chunk: Chunk, { palette, allowed }: { palette: Palette; allowed: boolean }): Promise<void> {
  if (['acTL', 'fcTL', 'fdAT'].includes(chunk.name)) throw new HeightmapPngError('animated PNGs are not supported')
  if (chunk.name === 'PLTE') {
    if (!allowed || palette.colors || chunk.length === 0 || chunk.length > 768 || chunk.length % 3 !== 0) throw invalid()
    palette.colors = await file.checked(chunk)
    return
  }
  if (/^[A-Z]/.test(chunk.name)) throw invalid()
  await file.skip(chunk)
}

function inflate(data: AsyncGenerator<Uint8Array<ArrayBuffer>>): ReadableStream<Uint8Array> {
  const compressed = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const next = await data.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel() { await data.return(undefined) },
  })
  return compressed.pipeThrough(new DecompressionStream('deflate'))
}

async function readScanlines(stream: ReadableStream<Uint8Array>, size: number, options: { cancelInput: () => Promise<unknown>; requireEnd: boolean }): Promise<Uint8Array> {
  const bytes = new Uint8Array(size)
  const reader = stream.getReader()
  let sizeRead = 0
  try {
    while (options.requireEnd || sizeRead < size) {
      const next = await reader.read()
      if (next.done) break
      if (next.value.length > size - sizeRead) throw new HeightmapPngError('PNG expands past its declared scanline size')
      bytes.set(next.value, sizeRead)
      sizeRead += next.value.length
    }
    if (sizeRead !== size) throw invalid()
    return bytes
  } finally {
    // Release any pending input read before cancelling the pipe.
    await options.cancelInput()
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function paeth(left: number, up: number, corner: number): number {
  const a = Math.abs(up - corner)
  const b = Math.abs(left - corner)
  const c = Math.abs(left + up - 2 * corner)
  return a <= b && a <= c ? left : b <= c ? up : corner
}

const byteAt = (bytes: Uint8Array, at: number): number => bytes[at] ?? 0

function unfilter(bytes: Uint8Array, { width, height, stride }: Header): void {
  const filters = [() => 0, (left: number) => left, (_: number, up: number) => up, (left: number, up: number) => (left + up) >>> 1, paeth]
  const pitch = 1 + width * stride
  for (let row = 0; row < height; row += 1) {
    const start = row * pitch
    const filter = filters[byteAt(bytes, start)]
    if (!filter) throw invalid()
    for (let x = 1; x < pitch; x += 1) {
      const at = start + x
      const left = x > stride ? byteAt(bytes, at - stride) : 0
      const up = byteAt(bytes, at - pitch)
      const corner = x > stride ? byteAt(bytes, at - pitch - stride) : 0
      bytes[at] = byteAt(bytes, at) + filter(left, up, corner)
    }
  }
}

const luma = (r: number, g: number, b: number): number => (2126 * r + 7152 * g + 722 * b) / 10_000

function samplesOf(bytes: Uint8Array, { width, height, depth, color, stride }: Header, palette: Palette): Float32Array {
  const channel = channelReader(bytes, depth)
  const step = depth / 8
  const max = depth === 8 ? 255 : 65535
  const colors = palette.colors
  return Float32Array.from({ length: width * height }, (_, pixel) => {
    const at = pixel * stride + Math.floor(pixel / width) + 1
    if (color === 0) return channel(at) / max
    if (color === 3) return paletteLuma(colors, channel(at)) / max
    return luma(channel(at), channel(at + step), channel(at + step * 2)) / max
  })
}

function channelReader(bytes: Uint8Array, depth: number): (at: number) => number {
  if (depth === 8) return (at) => bytes[at] ?? 0
  return (at) => ((bytes[at] ?? 0) << 8) + (bytes[at + 1] ?? 0)
}

function paletteLuma(colors: Uint8Array | undefined, index: number): number {
  const at = index * 3
  if (!colors || at >= colors.length) throw invalid()
  return luma(colors[at] ?? 0, colors[at + 1] ?? 0, colors[at + 2] ?? 0)
}

function weightsOf(bytes: Uint8Array, { width, height, depth, stride }: Header): Float32Array {
  const channel = channelReader(bytes, depth)
  const step = depth / 8
  const max = depth === 8 ? 255 : 65535
  const rgb = new Float32Array(width * height * 3)
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const from = pixel * stride + Math.floor(pixel / width) + 1
    for (let c = 0; c < 3; c += 1) rgb[pixel * 3 + c] = channel(from + c * step) / max
  }
  return rgb
}

/** Decode one static project PNG, retaining only its bounded scanlines and its height samples. */
export async function readHeightmapPng(stream: ReadableStream<Uint8Array>): Promise<HeightmapImage> {
  const { header, bytes, palette } = await decodePng(stream, false)
  return { width: header.width, height: header.height, depth: header.depth, samples: samplesOf(bytes, header, palette) }
}

/** Verify the complete PNG through IEND and preserve the independent red, green and blue weights. */
export async function readWeightMapPng(stream: ReadableStream<Uint8Array>): Promise<WeightMapImage> {
  const { header, bytes } = await decodePng(stream, true)
  return { width: header.width, height: header.height, rgb: weightsOf(bytes, header) }
}

async function decodePng(stream: ReadableStream<Uint8Array>, weights: boolean) {
  const reader = stream.getReader()
  const cancel = () => reader.cancel().catch(() => undefined)
  try {
    const file = new PngBytes(reader, weights ? MAX_WEIGHT_MAP_BYTES : Infinity)
    const header = await readHeader(file, weights)
    const { width, height, stride } = header
    const palette: Palette = {}
    const bytes = await readScanlines(inflate(imageData(file, header, palette)), height * (1 + width * stride), { cancelInput: cancel, requireEnd: weights })
    unfilter(bytes, header)
    return { header, bytes, palette }
  } catch (error: unknown) {
    throw error instanceof HeightmapPngError ? error : invalid()
  } finally {
    await cancel()
    reader.releaseLock()
  }
}
