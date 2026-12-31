// The one module of the engine that names three's Draco and Meshopt decoders
// (ADR 0076). Both are a dynamic import() that only a compressed glTF
// triggers, so a game with none never downloads them.
import { LoadingManager } from 'three/webgpu'
import type { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { gltfExtensions } from './glb-document.js'

let draco: Promise<DRACOLoader> | null = null
let meshopt: Promise<typeof MeshoptDecoder> | null = null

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

/** Gives `loader` the decoders a glTF document declares, and loads no other. */
export async function addDecoders(loader: GLTFLoader, document: Record<string, unknown>): Promise<void> {
  const extensions = gltfExtensions(document)
  if (extensions.has('KHR_draco_mesh_compression')) loader.setDRACOLoader(await loadDraco())
  if (extensions.has('EXT_meshopt_compression') || extensions.has('KHR_meshopt_compression')) loader.setMeshoptDecoder(await loadMeshopt())
}
