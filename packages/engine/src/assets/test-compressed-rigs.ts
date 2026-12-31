// Test support for compressed glTFs (issue #477), excluded from builds: the rig
// fixture compressed with Draco and with Meshopt, the two files three's Draco
// loader asks for, and the `Worker` it decodes in, which Node does not have.
import dracoWasm from 'three/addons/libs/draco/gltf/draco_decoder.wasm?url&inline'
import dracoScript from 'three/addons/libs/draco/gltf/draco_wasm_wrapper.js?raw'
import { vi } from 'vitest'
import dracoRig from '../../fixtures/rig-draco.glb?inline'
import meshoptRig from '../../fixtures/rig-meshopt.glb?inline'
import { reportRejection } from '../report-rejection.js'
import type { ServedFiles } from '../test-rig.js'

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

type Handler = (event: { data: unknown }) => void

/** The script of the last blob url made: the decoder and three's worker code, as `DRACOLoader` joins them. */
let script: Promise<string> = Promise.resolve('')
let started = 0

/** Runs a classic worker's script as a module of this thread, with a scope of its own that posts to `receive`. */
async function run(code: string, receive: (data: unknown) => void): Promise<Handler> {
  // Not a Node process for the decoder, which would then read its wasm from disk. The number makes each worker a module of its own.
  const scope = `
    const process = undefined
    const importScripts = () => {}
    const self = Object.assign(Object.create(globalThis), { location: { href: 'blob:worker-${(started += 1)}' } })
    let onmessage`
  const module = `${scope}\n${code}\nexport const connect = (post) => { self.postMessage = post; return onmessage }`
  const { connect } = (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(module)}`)) as {
    connect: (post: (data: unknown, transfer: Transferable[]) => void) => Handler
  }
  return connect((data, transfer) => receive(structuredClone(data, { transfer })))
}

/** A `Worker` with no thread of its own: the real code of the worker, run in the test's. */
class SameThreadWorker {
  onmessage: Handler | null = null
  private readonly handler = script.then((code) => run(code, (data) => this.onmessage?.({ data })))

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    const data: unknown = structuredClone(message, { transfer })
    reportRejection(this.handler.then((handle) => handle({ data })), 'a worker of the test')
  }

  terminate(): void {}
}

/** Lets three's Draco loader decode in this test: undone with `vi.unstubAllGlobals()` and by the restore after each test. */
export function stubDracoWorker(): void {
  vi.stubGlobal('Worker', SameThreadWorker)
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    if (blob instanceof Blob) script = blob.text()
    return 'blob:draco-worker'
  })
}
