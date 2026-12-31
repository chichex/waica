// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { THREE } from '../index'
import { buildRootMotion } from '../components/animator-root-motion'
import unitBox from '../../fixtures/unit-box.glb?inline'
import { GltfModelBackend, type LoadedModel } from './model-backend'
import { readModelGeometry } from './model-geometry'
import { BASIS_FILES, COMPRESSED_RIG_FILES, PANEL_FILES, panelTexture, rendererWith, stubDecoderWorkers, stubImages, textBytes } from './test-compressed-rigs'
import { serveRig } from '../test-rig'
import { defined } from '../test-support'

/** The checked-in glb's bytes, decoded from the data URI Vite inlines it as. */
function fixtureBytes(): ArrayBuffer {
  const base64 = unitBox.slice(unitBox.indexOf(',') + 1)
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)).buffer
}

/** A `fetch` that serves the checked-in glb for one url and a 404 for any other. */
function serveFixture(url: string): void {
  vi.stubGlobal('fetch', (request: RequestInfo | URL) => {
    const asked = request instanceof Request ? request.url : String(request)
    const found = asked.endsWith(url)
    return Promise.resolve(found ? new Response(fixtureBytes(), { status: 200 }) : new Response('not found', { status: 404 }))
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('reserves a joint name before building an earlier mesh with the same name', async () => {
  const document = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { name: 'Hip.01' }],
    meshes: [{ name: 'Hip01', primitives: [{ attributes: {} }] }],
    skins: [{ joints: [1] }],
  }
  serveRig({ '/mesh-names.gltf': textBytes(JSON.stringify(document)) })

  const { scene } = await new GltfModelBackend().load('/mesh-names.gltf')

  expect(scene.children.map((node) => node.name)).toEqual(['Hip01_1', 'Hip01'])
  expect(scene.getObjectByName('Hip01')).toBeInstanceOf(THREE.Bone)
})

describe('GltfModelBackend over the real GLTFLoader (CA-19)', () => {
  it('parses a glb into a THREE.Group whose material is a MeshStandardMaterial of the engine THREE', async () => {
    serveFixture('/unit-box.glb')

    const model = await new GltfModelBackend().load('/unit-box.glb')

    expect(model.scene instanceof THREE.Group).toBe(true)
    let mesh: THREE.Mesh | undefined
    model.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) mesh = object
    })
    const box = defined(mesh, 'the fixture mesh')
    expect(box.material instanceof THREE.MeshStandardMaterial).toBe(true)
    expect(box.name).toBe('UnitBox')
    expect(box.geometry.getAttribute('position').count).toBe(8)
  })

  it('selects a joint by its original name even when an auxiliary node reserved its binding name', async () => {
    const document = {
      asset: { version: '2.0' },
      scenes: [{ nodes: [0, 1] }],
      nodes: [{ name: 'Hip.01' }, { name: 'Hip01' }],
      skins: [{ joints: [1] }],
    }
    serveRig({ '/collision.gltf': textBytes(JSON.stringify(document)) })
    const { scene } = await new GltfModelBackend().load('/collision.gltf')
    const binding = 'Hip01_1'
    const stride = new THREE.AnimationClip('stride', 1, [new THREE.VectorKeyframeTrack(`${binding}.position`, [0, 1], [0, 0, 0, 0, 0, 1])])
    const motion = buildRootMotion({ model: scene, entity: new THREE.Group().add(scene), animations: [stride], clips: { stride: { rootMotion: true } }, rootBone: 'Hip01', warn: vi.fn() })

    expect(motion.bone).toBe(scene.getObjectByName(binding))
    const delta = { byFrame: new Map<THREE.Bone | 'entity', { x: number; z: number }>(), turn: 0 }
    motion.tracks.get('stride')?.add(1, delta, { from: 0, to: 1, laps: 0 })
    expect([...delta.byFrame.values()]).toEqual([{ x: 0, z: 1 }])
  })

  it('rejects a file that cannot be loaded, without throwing synchronously', async () => {
    serveFixture('/unit-box.glb')
    await expect(new GltfModelBackend().load('/missing.glb')).rejects.toBeDefined()
  })

  it('leaves a file that is no glTF for three to refuse', async () => {
    serveRig({ '/notes.glb': textBytes('not a model') })
    await expect(new GltfModelBackend().load('/notes.glb')).rejects.toBeInstanceOf(SyntaxError)
  })
})

/** The names an Animator plays and hangs things by: each clip with its length and what it moves, and the bones. */
function namesOf({ scene, animations }: LoadedModel): unknown {
  const bones: string[] = []
  scene.traverse((object) => {
    if (object instanceof THREE.Bone) bones.push(object.name)
  })
  return { bones, clips: animations.map(({ name, duration, tracks }) => [name, duration, tracks.map((track) => track.name)]) }
}

function boundsOf({ scene }: LoadedModel): number[] {
  const { min, max } = readModelGeometry(scene).bounds
  return [...min.toArray(), ...max.toArray()]
}

const METHODS = ['draco', 'meshopt'] as const

/** `EXT_meshopt_compression` as its Khronos successor names it: the same stream, and a name as long. */
function asKhronosMeshopt(glb: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(glb.slice(0))
  const text = new TextDecoder('latin1').decode(bytes)
  for (const { index } of text.matchAll(/EXT_meshopt_compression/g)) bytes.set(new TextEncoder().encode('KHR'), index)
  return bytes.buffer
}

describe('a compressed glb (issue #477)', () => {
  const load = async (url: string, files = {}): Promise<LoadedModel> => {
    serveRig({ ...COMPRESSED_RIG_FILES, ...files })
    stubDecoderWorkers()
    return new GltfModelBackend().load(url)
  }

  it.each(METHODS)('with %s has the clips and the bones of the plain one, and its bounds', async (method) => {
    const plain = await load('/rig.glb')
    const compressed = await load(`/rig-${method}.glb`)

    expect(namesOf(plain)).toMatchObject({ bones: ['root', 'legL', 'legR'], clips: [['idle', 1, ['root.position']], ['walk', expect.closeTo(0.8, 5), expect.anything()], ['jump', 0.5, expect.anything()]] })
    expect(namesOf(compressed)).toEqual(namesOf(plain))
    // 14 bits over the rig's 1.8 m: about a tenth of a millimetre.
    expect(boundsOf(compressed)).toEqual(boundsOf(plain).map((value) => expect.closeTo(value, 3) as unknown))
  })

  it('reads KHR_meshopt_compression too', async () => {
    const plain = await load('/rig.glb')
    const compressed = await load('/khronos.glb', { '/khronos.glb': asKhronosMeshopt(COMPRESSED_RIG_FILES['/rig-meshopt.glb']) })

    expect(boundsOf(compressed)).toEqual(boundsOf(plain).map((value) => expect.closeTo(value, 3) as unknown))
  })
})

function nameAndSizeOf(model: LoadedModel): unknown {
  const { name, image } = panelTexture(model)
  const { width, height } = image as { width: number; height: number }
  return { name, width, height }
}

/** The largest level of a KTX2 texture, as it goes to the GPU. */
function largestLevelOf(texture: THREE.Texture): Uint8Array {
  return defined((texture as THREE.CompressedTexture).mipmaps[0], 'a level of the texture').data as Uint8Array
}

/** The color of each quarter of the panels' texture, as scripts/generate-textured-panels.mjs paints them, and the pixel in the middle of it. */
const QUARTERS = [
  { color: [200, 60, 50], x: 8, y: 4 },
  { color: [60, 160, 80], x: 24, y: 4 },
  { color: [50, 90, 190], x: 8, y: 12 },
  { color: [220, 190, 70], x: 24, y: 12 },
]

async function loadPanel(url: string, ...renderer: ConstructorParameters<typeof GltfModelBackend>): Promise<LoadedModel> {
  serveRig({ ...PANEL_FILES, ...BASIS_FILES })
  stubDecoderWorkers()
  stubImages()
  return new GltfModelBackend(...renderer).load(url)
}

describe('a glb with KTX2 textures (issue #483)', () => {
  it.each(['etc1s', 'uastc', 'uastc-meshopt'])('with %s has the texture of the plain one, by name and size, and its bounds', async (kind) => {
    const plain = await loadPanel('/panel.glb')
    const compressed = await loadPanel(`/panel-${kind}.glb`)

    expect(nameAndSizeOf(plain)).toEqual({ name: 'swatches', width: 32, height: 16 })
    expect(nameAndSizeOf(compressed)).toEqual(nameAndSizeOf(plain))
    expect(boundsOf(compressed)).toEqual(boundsOf(plain).map((value) => expect.closeTo(value, 3) as unknown))
  })

  it('uses the KTX2 one of a file that has a plain one too', async () => {
    const texture = panelTexture(await loadPanel('/panel-fallback.glb'))
    expect(texture.userData.mimeType).toBe('image/ktx2')
  })
})

describe('what a KTX2 texture takes on the GPU (issue #483)', () => {
  // A plain texture has 4 bytes a pixel.
  const PLAIN_BYTES = 32 * 16 * 4

  it.each([
    { gpu: 'BC', formats: ['bc', 's3tc'], etc1s: [THREE.RGBA_BPTC_Format, PLAIN_BYTES / 4], uastc: [THREE.RGBA_BPTC_Format, PLAIN_BYTES / 4] },
    { gpu: 'ETC2 and ASTC', formats: ['etc1', 'etc2', 'astc'], etc1s: [THREE.RGB_ETC2_Format, PLAIN_BYTES / 8], uastc: [THREE.RGBA_ASTC_4x4_Format, PLAIN_BYTES / 4] },
  ])('is a format of the GPU, with $gpu', async ({ formats, ...expected }) => {
    const renderer = rendererWith('webgpu', ...formats)
    for (const kind of ['etc1s', 'uastc'] as const) {
      const texture = panelTexture(await loadPanel(`/panel-${kind}.glb`, renderer))
      expect([texture.format, largestLevelOf(texture).byteLength], kind).toEqual(expected[kind])
    }
  })

  it.each([
    ['without a renderer', undefined],
    ['with one that could not initialize', () => Promise.resolve(null)],
    ['on a GPU with no compressed format', rendererWith('webgl2')],
  ])('is a plain texture %s, with its colors and its smaller levels', async (_when, renderer) => {
    for (const kind of ['etc1s', 'uastc']) {
      const texture = panelTexture(await loadPanel(`/panel-${kind}.glb`, renderer))
      const pixels = largestLevelOf(texture)

      expect([texture.format, pixels.byteLength, texture.mipmaps.length], kind).toEqual([THREE.RGBAFormat, PLAIN_BYTES, 6])
      for (const { color, x, y } of QUARTERS) {
        const at = (y * 32 + x) * 4
        const differences = color.map((value, channel) => Math.abs(value - defined(pixels[at + channel])))
        expect(Math.max(...differences), `${kind} at ${x}, ${y}`).toBeLessThanOrEqual(6)
      }
    }
  })
})

describe('a glTF that uses an extension the engine does not support (issue #477)', () => {
  const loadUsing = async (extensions: { used: string[]; required?: string[] }): Promise<LoadedModel> => {
    const document = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Rock' }], extensionsUsed: extensions.used, extensionsRequired: extensions.required }
    serveRig({ '/rock.gltf': textBytes(JSON.stringify(document)) })
    return new GltfModelBackend().load('/rock.gltf')
  }

  it('fails naming the file and each one it requires', async () => {
    await expect(loadUsing({ used: ['ACME_fur'], required: ['ACME_fur'] })).rejects.toThrow('"/rock.gltf" requires a glTF extension the engine does not support: "ACME_fur"')
    await expect(loadUsing({ used: ['ACME_fur', 'ACME_moss'], required: ['ACME_moss', 'KHR_materials_unlit', 'ACME_fur'] })).rejects.toThrow(
      '"/rock.gltf" requires glTF extensions the engine does not support: "ACME_moss", "ACME_fur"',
    )
  })

  it('loads when the file only uses it', async () => {
    const { scene } = await loadUsing({ used: ['ACME_fur', 'ACME_moss'] })
    expect(scene.getObjectByName('Rock')).toBeDefined()
  })
})
