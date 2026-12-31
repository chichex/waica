// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The decoders imported so far, in order. */
const { imported } = vi.hoisted(() => ({ imported: [] as string[] }))
vi.mock('three/addons/loaders/DRACOLoader.js', (importOriginal) => {
  imported.push('draco')
  return importOriginal()
})
vi.mock('three/addons/libs/meshopt_decoder.module.js', (importOriginal) => {
  imported.push('meshopt')
  return importOriginal()
})
vi.mock('three/addons/loaders/KTX2Loader.js', (importOriginal) => {
  imported.push('ktx2')
  return importOriginal()
})

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import * as THREE from 'three/webgpu'
import { serveRig } from '../test-rig.js'
import { GltfModelBackend } from './model-backend.js'
import { BASIS_FILES, COMPRESSED_RIG_FILES, PANEL_FILES, panelTexture, rendererWith, stubDecoderWorkers, stubImages } from './test-compressed-rigs.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('imports no decoder for a plain glb, and for a compressed one only its own (issue #477, issue #483)', async () => {
  serveRig({ ...COMPRESSED_RIG_FILES, ...PANEL_FILES, ...BASIS_FILES })
  stubDecoderWorkers()
  stubImages()
  const renderer = vi.fn(() => Promise.resolve(null))
  const backend = new GltfModelBackend(renderer)

  await backend.load('/rig.glb')
  await backend.load('/panel.glb')
  expect(imported).toEqual([])

  await backend.load('/rig-meshopt.glb')
  expect(imported).toEqual(['meshopt'])

  await backend.load('/rig-draco.glb')
  expect(imported).toEqual(['meshopt', 'draco'])
  expect(renderer).not.toHaveBeenCalled()

  // It has a PNG too, so it only uses the extension and does not require it.
  await backend.load('/panel-fallback.glb')
  expect(imported).toEqual(['meshopt', 'draco', 'ktx2'])
  expect(renderer).toHaveBeenCalledTimes(1)

  // A second Game shares them.
  await new GltfModelBackend().load('/rig-draco.glb')
  await new GltfModelBackend().load('/panel-etc1s.glb')
  expect(imported).toEqual(['meshopt', 'draco', 'ktx2'])
})

it('asks for the files of Draco again after one of them failed to arrive', async () => {
  // A page of its own, where no Draco file was decoded yet.
  vi.resetModules()
  const page = await import('./model-backend.js')
  const backend = new page.GltfModelBackend()
  stubDecoderWorkers()

  serveRig({ '/rig-draco.glb': COMPRESSED_RIG_FILES['/rig-draco.glb'], '/draco_wasm_wrapper.js': COMPRESSED_RIG_FILES['/draco_wasm_wrapper.js'] })
  await expect(backend.load('/rig-draco.glb')).rejects.toThrow('404')

  serveRig(COMPRESSED_RIG_FILES)
  const { animations } = await backend.load('/rig-draco.glb')
  expect(animations.map(({ name }) => name)).toEqual(['idle', 'walk', 'jump'])
})

describe('the files of the KTX2 decoder, when one of them fails to arrive (issue #483)', () => {
  const WITHOUT_WASM = { ...PANEL_FILES, '/basis_transcoder.js': BASIS_FILES['/basis_transcoder.js'] }

  /** A backend in a page of its own, where no KTX2 file was decoded yet. */
  const inNewPage = async (): Promise<GltfModelBackend> => {
    vi.resetModules()
    const page = await import('./model-backend.js')
    return new page.GltfModelBackend()
  }

  it('fails a model that requires them, and asks for them again for the next one', async () => {
    const { KTX2Loader } = await import('three/addons/loaders/KTX2Loader.js')
    const dispose = vi.spyOn(KTX2Loader.prototype, 'dispose')
    const backend = await inNewPage()

    serveRig(WITHOUT_WASM)
    await expect(backend.load('/panel-etc1s.glb')).rejects.toThrow('404')
    // Or three would warn of two active loaders at the retry.
    expect(dispose).toHaveBeenCalledTimes(1)

    serveRig({ ...PANEL_FILES, ...BASIS_FILES })
    stubDecoderWorkers()
    expect(panelTexture(await backend.load('/panel-etc1s.glb')).name).toBe('swatches')
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('draws the plain texture of a model that has one too, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const backend = await inNewPage()
    serveRig(WITHOUT_WASM)
    stubDecoderWorkers()
    stubImages()

    expect(panelTexture(await backend.load('/panel-fallback.glb')).userData.mimeType).toBe('image/png')
    const ours = warn.mock.calls.map(([said]) => String(said)).filter((said) => said.startsWith('[waica]'))
    expect(ours).toEqual([expect.stringContaining('the decoder of KTX2 textures did not load')])
  })
})

describe('the formats KTX2 textures are decoded to (issue #483)', () => {
  beforeEach(() => {
    serveRig({ ...PANEL_FILES, ...BASIS_FILES })
    stubDecoderWorkers()
    // three warns when a page has loaders for two GPUs, which only a test has.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('share one loader, and so its workers, among the Games whose GPU has the same ones', async () => {
    const given = vi.spyOn(GLTFLoader.prototype, 'setKTX2Loader')
    for (const renderer of [rendererWith('webgpu', 'bc'), rendererWith('webgl2', 'bc'), rendererWith('webgpu', 'etc2')]) {
      await new GltfModelBackend(renderer).load('/panel-uastc.glb')
    }

    const [first, same, other] = given.mock.calls.map(([loader]) => loader)
    expect(same).toBe(first)
    expect(other).not.toBe(first)
  })

  const MESA = ['astc', 'etc1', 'etc2', 's3tc', 'bc']
  it.each([
    { where: 'WebGL2 on Linux, where they are emulated', platform: 'Linux x86_64', backend: 'webgl2', formats: MESA, emulated: true },
    { where: 'WebGPU on Linux', platform: 'Linux x86_64', backend: 'webgpu', formats: MESA, emulated: false },
    { where: 'WebGL2 on another system', platform: 'MacIntel', backend: 'webgl2', formats: MESA, emulated: false },
    { where: 'WebGL2 on Linux with a GPU that has no BC', platform: 'Linux armv8l', backend: 'webgl2', formats: ['astc', 'etc1', 'etc2'], emulated: false },
  ] as const)('leave ASTC and ETC out only where they are emulated: $where', async ({ platform, backend, formats, emulated }) => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
    const models = new GltfModelBackend(rendererWith(backend, ...formats))
    const [etc1s, uastc] = [panelTexture(await models.load('/panel-etc1s.glb')), panelTexture(await models.load('/panel-uastc.glb'))]

    expect([etc1s.format, uastc.format]).toEqual(emulated ? [THREE.RGBA_BPTC_Format, THREE.RGBA_BPTC_Format] : [THREE.RGB_ETC2_Format, THREE.RGBA_ASTC_4x4_Format])
  })
})
