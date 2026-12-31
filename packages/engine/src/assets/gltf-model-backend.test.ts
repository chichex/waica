// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { THREE } from '../index'
import unitBox from '../../fixtures/unit-box.glb?inline'
import { GltfModelBackend, type LoadedModel } from './model-backend'
import { readModelGeometry } from './model-geometry'
import { COMPRESSED_RIG_FILES, stubDracoWorker, textBytes } from './test-compressed-rigs'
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
    stubDracoWorker()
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

describe('a glTF that uses an extension the engine does not support (issue #477)', () => {
  const loadUsing = async (extensions: { used: string[]; required?: string[] }): Promise<LoadedModel> => {
    const document = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Rock' }], extensionsUsed: extensions.used, extensionsRequired: extensions.required }
    serveRig({ '/rock.gltf': textBytes(JSON.stringify(document)) })
    return new GltfModelBackend().load('/rock.gltf')
  }

  it('fails naming the file and each one it requires', async () => {
    const basisu = 'KHR_texture_basisu'
    await expect(loadUsing({ used: [basisu], required: [basisu] })).rejects.toThrow('"/rock.gltf" requires a glTF extension the engine does not support: "KHR_texture_basisu"')
    await expect(loadUsing({ used: [basisu, 'ACME_moss'], required: ['ACME_moss', 'KHR_materials_unlit', basisu] })).rejects.toThrow(
      '"/rock.gltf" requires glTF extensions the engine does not support: "ACME_moss", "KHR_texture_basisu"',
    )
  })

  it('loads when the file only uses it', async () => {
    const { scene } = await loadUsing({ used: ['KHR_texture_basisu', 'ACME_moss'] })
    expect(scene.getObjectByName('Rock')).toBeDefined()
  })
})
