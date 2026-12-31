// Writes the panels of packages/engine/fixtures/ (issue #483): one quad with a
// texture of four flat colors, as a PNG (panel.glb), as a KTX2 of each kind
// (panel-etc1s.glb, panel-uastc.glb), as a KTX2 with the PNG beside it for who
// cannot read the first (panel-fallback.glb), and as a KTX2 in a file whose
// shape is compressed with Meshopt too (panel-uastc-meshopt.glb).
// The engine's README gives the commands of glTF Transform to an author, but
// they need KTX-Software installed, so this encodes with the same Basis
// Universal encoder built to wasm. npm downloads it, at a fixed version and to
// a temporary directory, so it needs the network; the repository does not
// depend on it and the tests read the committed files.
// Usage: node scripts/generate-textured-panels.mjs
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

const ENCODER = 'ktx2-encoder@0.6.0'
const GLTF_TRANSFORM = '@gltf-transform/cli@4.5.1'
const BASISU = 'KHR_texture_basisu'

const fixture = (name) => fileURLToPath(new URL(`../packages/engine/fixtures/${name}`, import.meta.url))

const WIDTH = 32
const HEIGHT = 16
/** The color of each quarter: the two of the top, then the two of the bottom. */
const QUARTERS = [[200, 60, 50], [60, 160, 80], [50, 90, 190], [220, 190, 70]]

/** The texture's pixels, RGBA from the top left. */
const PIXELS = Uint8Array.from(Array.from({ length: WIDTH * HEIGHT }, (_, index) => {
  const [right, bottom] = [index % WIDTH >= WIDTH / 2, index >= (WIDTH * HEIGHT) / 2]
  return [...QUARTERS[Number(right) + 2 * Number(bottom)], 255]
}).flat())

/** The pixels as an RGBA PNG. */
function png() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const [length, checksum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    checksum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(WIDTH, 0)
  header.writeUInt32BE(HEIGHT, 4)
  // 8 bits per channel, RGBA.
  header.set([8, 6], 8)
  // Each row behind a 0: no filter.
  const rows = Array.from({ length: HEIGHT }, (_, y) => Buffer.from([0, ...PIXELS.subarray(y * WIDTH * 4, (y + 1) * WIDTH * 4)]))
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}

const FLOAT = 5126
const UNSIGNED_SHORT = 5123
const ARRAY_BUFFER = 34962
const ELEMENT_ARRAY_BUFFER = 34963

const bytesOf = (array) => Buffer.from(array.buffer)

/** A quad 1 wide and 0.5 tall around the origin, facing +z, with the whole texture on it. */
const GEOMETRY = [
  { bytes: bytesOf(Float32Array.of(-0.5, -0.25, 0, 0.5, -0.25, 0, 0.5, 0.25, 0, -0.5, 0.25, 0)), target: ARRAY_BUFFER, accessor: { componentType: FLOAT, count: 4, type: 'VEC3', min: [-0.5, -0.25, 0], max: [0.5, 0.25, 0] } },
  { bytes: bytesOf(Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1)), target: ARRAY_BUFFER, accessor: { componentType: FLOAT, count: 4, type: 'VEC3' } },
  { bytes: bytesOf(Float32Array.of(0, 1, 1, 1, 1, 0, 0, 0)), target: ARRAY_BUFFER, accessor: { componentType: FLOAT, count: 4, type: 'VEC2' } },
  { bytes: bytesOf(Uint16Array.of(0, 1, 2, 0, 2, 3)), target: ELEMENT_ARRAY_BUFFER, accessor: { componentType: UNSIGNED_SHORT, count: 6, type: 'SCALAR' } },
]

const paddedTo4 = (bytes, fill) => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, fill)])

/** The panel with its texture as a PNG, as a KTX2, or as both, where the file only uses the KTX2 one and does not require it. */
function panel({ png: plain, ktx2 }) {
  const images = [...(plain ? [{ bytes: plain, mimeType: 'image/png' }] : []), ...(ktx2 ? [{ bytes: ktx2, mimeType: 'image/ktx2' }] : [])]
  const parts = [...GEOMETRY, ...images].map(({ bytes, target }) => ({ bytes, padded: paddedTo4(Buffer.from(bytes), 0), target }))
  const binary = Buffer.concat(parts.map(({ padded }) => padded))
  const offsetOf = (index) => parts.slice(0, index).reduce((sum, { padded }) => sum + padded.length, 0)
  const json = {
    asset: { version: '2.0', generator: 'waica scripts/generate-textured-panels.mjs' },
    ...(ktx2 ? { extensionsUsed: [BASISU] } : {}),
    ...(ktx2 && !plain ? { extensionsRequired: [BASISU] } : {}),
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Panel', mesh: 0 }],
    meshes: [{ name: 'Panel', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: 'Paint', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 } }],
    textures: [{ ...(plain ? { source: 0 } : {}), ...(ktx2 ? { extensions: { [BASISU]: { source: images.length - 1 } } } : {}) }],
    images: images.map(({ mimeType }, index) => ({ name: 'swatches', mimeType, bufferView: GEOMETRY.length + index })),
    accessors: GEOMETRY.map(({ accessor }, bufferView) => ({ bufferView, ...accessor })),
    bufferViews: parts.map(({ bytes, target }, index) => ({ buffer: 0, byteOffset: offsetOf(index), byteLength: bytes.length, ...(target ? { target } : {}) })),
    buffers: [{ byteLength: binary.length }],
  }
  const chunk = (type, data) => Buffer.concat([bytesOf(Uint32Array.of(data.length)), Buffer.from(type, 'latin1'), data])
  const chunks = Buffer.concat([chunk('JSON', paddedTo4(Buffer.from(JSON.stringify(json)), 0x20)), chunk('BIN\0', binary)])
  return Buffer.concat([Buffer.from('glTF', 'latin1'), bytesOf(Uint32Array.of(2, 12 + chunks.length)), chunks])
}

/** The texture as KTX2, with its smaller levels, of each kind. */
async function encodeKtx2(image) {
  const directory = await mkdtemp(path.join(tmpdir(), 'waica-ktx2-encoder-'))
  try {
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', directory, ENCODER], { stdio: 'inherit' })
    const { encodeToKTX2 } = await import(pathToFileURL(path.join(directory, 'node_modules/ktx2-encoder/dist/node/index.js')).href)
    const encode = (isUASTC) => encodeToKTX2(image, {
      isUASTC,
      generateMipmap: true,
      // A color texture: sRGB, as glTF Transform marks one.
      isPerceptual: true,
      isSetKTX2SRGBTransferFunc: true,
      // Zstandard over UASTC, as glTF Transform's command does.
      needSupercompression: isUASTC,
      imageDecoder: () => Promise.resolve({ width: WIDTH, height: HEIGHT, data: PIXELS }),
    })
    return { etc1s: await encode(false), uastc: await encode(true) }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

const image = png()
const { etc1s, uastc } = await encodeKtx2(image)
const files = {
  'panel.glb': panel({ png: image }),
  'panel-etc1s.glb': panel({ ktx2: etc1s }),
  'panel-uastc.glb': panel({ ktx2: uastc }),
  'panel-fallback.glb': panel({ png: image, ktx2: etc1s }),
}
for (const [name, bytes] of Object.entries(files)) {
  await writeFile(fixture(name), bytes)
  console.log(`wrote ${name} (${bytes.length} bytes)`)
}
execFileSync('npx', ['--yes', GLTF_TRANSFORM, 'meshopt', fixture('panel-uastc.glb'), fixture('panel-uastc-meshopt.glb')], { stdio: 'inherit' })
