// Test support for compressed glTFs (issues #477 and #483), excluded from
// builds: the rig fixture compressed with Draco and with Meshopt, the panel
// fixture with its texture as a PNG and as each kind of KTX2, the files that
// three's Draco and KTX2 loaders ask for, and what a page has and the tests do
// not: the `Worker` they decode in, images and a GPU with compressed formats.
import basisWasm from 'three/addons/libs/basis/basis_transcoder.wasm?url&inline'
import basisScript from 'three/addons/libs/basis/basis_transcoder.js?raw'
import dracoWasm from 'three/addons/libs/draco/gltf/draco_decoder.wasm?url&inline'
import dracoScript from 'three/addons/libs/draco/gltf/draco_wasm_wrapper.js?raw'
import type { MeshStandardMaterial, Texture, WebGPURenderer } from 'three/webgpu'
import { vi } from 'vitest'
import etc1sPanel from '../../fixtures/panel-etc1s.glb?inline'
import fallbackPanel from '../../fixtures/panel-fallback.glb?inline'
import uastcMeshoptPanel from '../../fixtures/panel-uastc-meshopt.glb?inline'
import uastcPanel from '../../fixtures/panel-uastc.glb?inline'
import plainPanel from '../../fixtures/panel.glb?inline'
import dracoRig from '../../fixtures/rig-draco.glb?inline'
import meshoptRig from '../../fixtures/rig-meshopt.glb?inline'
import type { RenderBackend } from '../render-readiness.js'
import { reportRejection } from '../report-rejection.js'
import { meshesUnder } from '../test-game-3d.js'
import type { ServedFiles } from '../test-rig.js'
import { defined } from '../test-support.js'
import type { LoadedModel } from './model-backend.js'

/** The bytes of a file Vite inlines as a data URI. */
function bytesOf(dataUri: string): ArrayBuffer {
  return Uint8Array.from(atob(dataUri.slice(dataUri.indexOf(',') + 1)), (char) => char.charCodeAt(0)).buffer
}

export const textBytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer

/** What `serveRig` serves besides the plain rig: the two compressed ones and the files of the Draco decoder. */
export const COMPRESSED_RIG_FILES = {
  '/rig-draco.glb': bytesOf(dracoRig),
  '/rig-meshopt.glb': bytesOf(meshoptRig),
  '/draco_decoder.wasm': bytesOf(dracoWasm),
  '/draco_wasm_wrapper.js': textBytes(dracoScript),
} satisfies ServedFiles

/** The files of the KTX2 decoder. */
export const BASIS_FILES = {
  '/basis_transcoder.wasm': bytesOf(basisWasm),
  '/basis_transcoder.js': textBytes(basisScript),
} satisfies ServedFiles

/** The panels: the plain one, those with a KTX2 texture, and the one that has both. */
export const PANEL_FILES = {
  '/panel.glb': bytesOf(plainPanel),
  '/panel-etc1s.glb': bytesOf(etc1sPanel),
  '/panel-uastc.glb': bytesOf(uastcPanel),
  '/panel-uastc-meshopt.glb': bytesOf(uastcMeshoptPanel),
  '/panel-fallback.glb': bytesOf(fallbackPanel),
} satisfies ServedFiles

type Handler = (event: { data: unknown }) => void

/** What the tests made a `blob:` url of, by the url: the code of a worker (the decoder and three's own, as its loaders join them) or an image. */
const blobs = new Map<string, Blob>()
let started = 0

/** Runs a classic worker's script as a module of this thread, with a scope of its own that posts to `receive`. */
async function run(code: string, receive: (data: unknown) => void): Promise<Handler> {
  // Not a Node process for the decoder, which would then read its wasm from disk. The number makes each worker a module of its own.
  // Its `self` has properties of its own: an assignment would reach the setters of happy-dom's window, which every worker shares.
  const scope = `
    const process = undefined
    const importScripts = () => {}
    let onmessage, reply
    const self = Object.create(globalThis, {
      location: { value: { href: 'blob:worker-${(started += 1)}' } },
      addEventListener: { value: (_type, listener) => { onmessage = listener } },
      postMessage: { value: (data, transfer) => reply(data, transfer) },
    })`
  const module = `${scope}\n${code}\nexport const connect = (post) => { reply = post; return onmessage }`
  const { connect } = (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(module)}`)) as {
    connect: (post: (data: unknown, transfer: Transferable[]) => void) => Handler
  }
  return connect((data, transfer) => receive(structuredClone(data, { transfer })))
}

/** A `Worker` with no thread of its own: the real code of the worker, run in the test's. */
class SameThreadWorker {
  onmessage: Handler | null = null
  private readonly listeners: Handler[] = []
  private readonly handler: Promise<Handler>

  constructor(url: string) {
    const script = blobs.get(url)?.text() ?? Promise.reject(new Error(`no script behind ${url}`))
    this.handler = script.then((code) => run(code, (data) => this.receive(data)))
  }

  addEventListener(_type: 'message', listener: Handler): void {
    this.listeners.push(listener)
  }

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    const data: unknown = structuredClone(message, { transfer })
    reportRejection(this.handler.then((handle) => handle({ data })), 'a worker of the test')
  }

  terminate(): void {}

  private receive(data: unknown): void {
    this.onmessage?.({ data })
    for (const listener of this.listeners) listener({ data })
  }
}

/** Lets three's Draco and KTX2 loaders decode in this test: undone with `vi.unstubAllGlobals()` and by the restore after each test. */
export function stubDecoderWorkers(): void {
  vi.stubGlobal('Worker', SameThreadWorker)
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:test-${blobs.size}`
    if (blob instanceof Blob) blobs.set(url, blob)
    return url
  })
}

/** The size a PNG says it has. Its pixels are not read. */
async function pngSize(image: Blob): Promise<{ width: number; height: number }> {
  const header = new DataView(await image.arrayBuffer())
  if (header.getUint32(0) !== 0x89504e47) throw new Error('not a PNG')
  return { width: header.getUint32(16), height: header.getUint32(20) }
}

/**
 * Lets a glb with a PNG load in this test, after `serveRig` and
 * `stubDecoderWorkers`. happy-dom decodes no image and never says so, which
 * would leave the model loading for good: here an image is its size alone.
 */
export function stubImages(): void {
  const served = globalThis.fetch
  vi.stubGlobal('fetch', async (request: RequestInfo | URL) => {
    const blob = typeof request === 'string' ? blobs.get(request) : undefined
    return blob ? new Response(await blob.arrayBuffer(), { status: 200 }) : served(request)
  })
  vi.stubGlobal('createImageBitmap', pngSize)
}

/** The texture of a loaded panel. */
export function panelTexture({ scene }: LoadedModel): Texture {
  const { material } = defined(meshesUnder(scene)[0], 'the mesh of the panel')
  return defined((material as MeshStandardMaterial).map, 'the texture of the panel')
}

/** How a model backend is given a renderer that already initialized, on a GPU with these `texture-compression-*` features of three's. */
export function rendererWith(backend: RenderBackend, ...formats: string[]): () => Promise<WebGPURenderer> {
  const renderer = {
    isWebGPURenderer: true,
    backend: { isWebGPUBackend: backend === 'webgpu' },
    hasFeature: (name: string): boolean => formats.some((format) => name === `texture-compression-${format}`),
  }
  return () => Promise.resolve(renderer as unknown as WebGPURenderer)
}
