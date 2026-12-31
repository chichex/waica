// The one module of the engine that names three's decoders of a compressed
// glTF: Draco and Meshopt for its shapes (ADR 0076), KTX2 for its textures
// (ADR 0079). Each is a dynamic import() that only a file compressed with it
// triggers, so a game with none never downloads them.
import { LoadingManager, type WebGPURenderer } from 'three/webgpu'
import type { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { KTX2Loader, KTX2LoaderWorkerConfig } from 'three/addons/loaders/KTX2Loader.js'
import { backendOf } from '../render-readiness.js'
import { gltfExtensions, requiredGltfExtensions } from './glb-document.js'

/** Hands over the renderer that draws the models once it initialized, or null when it could not. */
export type ReadyRenderer = () => Promise<WebGPURenderer | null>

const KTX2_TEXTURES = 'KHR_texture_basisu'

let draco: Promise<DRACOLoader> | null = null
let meshopt: Promise<typeof MeshoptDecoder> | null = null
/** By the formats each decodes to: the Games whose GPU has the same ones share a loader, and so its workers. */
const ktx2 = new Map<string, Promise<KTX2Loader>>()

/**
 * Three's Draco loader, once per page: every Game shares its workers. It finds
 * its two files with `new URL(…, import.meta.url)`, which the project's build
 * turns into files of the game, and asks for them at the first decode. When the
 * import or one of them fails, the loader is forgotten, so a later file may
 * retry: three's keeps the failure for good.
 */
function loadDraco(): Promise<DRACOLoader> {
  const forget = (): void => {
    draco = null
  }
  draco ??= import('three/addons/loaders/DRACOLoader.js')
    .then((module) => new module.DRACOLoader(new LoadingManager(undefined, undefined, forget)).setDecoderPath(module.DRACO_GLTF_CONFIG))
    .catch((error: unknown) => {
      forget()
      throw error
    })
  return draco
}

/** Three's Meshopt decoder, once per page: one module, with its wasm inside. */
function loadMeshopt(): Promise<typeof MeshoptDecoder> {
  meshopt ??= import('three/addons/libs/meshopt_decoder.module.js')
    .then((module) => module.MeshoptDecoder)
    .catch((error: unknown) => {
      meshopt = null
      throw error
    })
  return meshopt
}

/** With no renderer to ask, no compressed format: the textures are decoded to plain ones. */
const PLAIN_ONLY: KTX2LoaderWorkerConfig = {
  astcSupported: false,
  astcHDRSupported: false,
  etc1Supported: false,
  etc2Supported: false,
  dxtSupported: false,
  bptcSupported: false,
  pvrtcSupported: false,
}

/**
 * Whether ASTC and ETC are there in name alone: on Linux, Mesa offers them on a
 * GPU without them and unpacks the textures in its memory. This is the test
 * three does, but it does it only for its WebGLRenderer, and the engine reaches
 * WebGL2 through its WebGPURenderer.
 */
function emulatesFormats(renderer: WebGPURenderer, formats: KTX2LoaderWorkerConfig): boolean {
  if (backendOf(renderer.backend) === 'webgpu') return false
  const onLinux = navigator.platform.includes('Linux') && !navigator.userAgent.includes('Android')
  return onLinux && formats.astcSupported && formats.etc2Supported && formats.bptcSupported && formats.dxtSupported
}

/** Gives `loader` the formats that `renderer` keeps compressed in the memory of its GPU. */
function chooseFormats(loader: KTX2Loader, renderer: WebGPURenderer): void {
  const formats = loader.detectSupport(renderer).workerConfig
  if (emulatesFormats(renderer, formats)) loader.workerConfig = { ...formats, astcSupported: false, etc1Supported: false, etc2Supported: false }
}

/**
 * Three's KTX2 loader for the formats of `renderer`, with its two files, which
 * it finds as Draco's does, already here: `GLTFLoader` skips a texture that
 * fails, so a file that did not arrive has to stop the model before it is
 * parsed. As with Draco, a failure is forgotten so that a later file may retry.
 */
async function loadKtx2(renderer: WebGPURenderer | null): Promise<KTX2Loader> {
  const module = await import('three/addons/loaders/KTX2Loader.js')
  const loader = new module.KTX2Loader()
  loader.workerConfig = PLAIN_ONLY
  if (renderer) chooseFormats(loader, renderer)
  const formats = JSON.stringify(loader.workerConfig)
  const known = ktx2.get(formats)
  if (known) return known
  const ready = loader.init().then(
    () => loader,
    (error: unknown) => {
      ktx2.delete(formats)
      // three counts it as active until then, and warns of a second one at the retry.
      loader.dispose()
      throw error
    },
  )
  ktx2.set(formats, ready)
  return ready
}

/** A glTF file: its JSON, and the url it came from, to name it in a warning. */
export interface GltfFile {
  readonly document: Record<string, unknown>
  readonly url: string
}

/** Gives `loader` the KTX2 decoder. When it does not arrive, a file that brings plain textures too is drawn with those. */
async function addTextureDecoder(loader: GLTFLoader, { document, url }: GltfFile, renderer: ReadyRenderer): Promise<void> {
  try {
    loader.setKTX2Loader(await loadKtx2(await renderer()))
  } catch (error: unknown) {
    if (requiredGltfExtensions(document).includes(KTX2_TEXTURES)) throw error
    console.warn(`[waica] assets: the decoder of KTX2 textures did not load, so "${url}" draws the plain ones it brings`, error)
  }
}

/** Gives `loader` the decoders a glTF document declares, and loads no other. `renderer` is asked only for KTX2 textures. */
export async function addDecoders(loader: GLTFLoader, file: GltfFile, renderer: ReadyRenderer): Promise<void> {
  const extensions = gltfExtensions(file.document)
  if (extensions.has('KHR_draco_mesh_compression')) loader.setDRACOLoader(await loadDraco())
  if (extensions.has('EXT_meshopt_compression') || extensions.has('KHR_meshopt_compression')) loader.setMeshoptDecoder(await loadMeshopt())
  if (extensions.has(KTX2_TEXTURES)) await addTextureDecoder(loader, file, renderer)
}
