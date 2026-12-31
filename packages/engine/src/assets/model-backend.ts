import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { assetName } from './asset-names.js'
import { addDecoders, type ReadyRenderer } from './glb-decoders.js'
import { parseGlbDocument, parseGltfDocument, unsupportedGltfExtensions } from './glb-document.js'

/** What a model backend hands the cache: the glTF's scene graph and its animation clips. */
export interface LoadedModel {
  scene: THREE.Group
  animations: THREE.AnimationClip[]
}

/**
 * The seam between `game.assets.model()` and the browser (ADR 0013's move,
 * applied to glTF — ADR 0019). `load` resolves once the file behind `url` is
 * parsed, embedded textures included; it rejects on a load error and never
 * throws synchronously. A test injects `FakeModelBackend`
 * (assets/test-helpers.ts) through `GameOptions.models`.
 */
export interface ModelBackend {
  load(url: string): Promise<LoadedModel>
}

/** What a loader reports (an `ErrorEvent`, a string, an `Error`) as an `Error` naming the file. */
function asError(error: unknown, url: string): Error {
  if (error instanceof Error) return error
  return new Error(`failed to load "${assetName(url)}"`, { cause: error })
}

/** The JSON of a glTF file, binary or text; null for a file that is neither, which is left for three's loader to refuse. */
function documentOf(data: string | ArrayBuffer): Record<string, unknown> | null {
  if (typeof data === 'string') return parseGltfDocument(data)
  const bytes = new Uint8Array(data)
  return parseGlbDocument(bytes) ?? parseGltfDocument(new TextDecoder().decode(bytes))
}

/** Throws, naming the file and the extensions, for a document that requires any the engine does not support. */
function refuseUnsupported(document: Record<string, unknown>, url: string): void {
  const unsupported = unsupportedGltfExtensions(document)
  if (unsupported.length === 0) return
  const names = unsupported.map((name) => `"${name}"`).join(', ')
  throw new Error(`"${assetName(url)}" requires ${unsupported.length === 1 ? 'a glTF extension' : 'glTF extensions'} the engine does not support: ${names}`)
}

/**
 * The real implementation: one `GLTFLoader` per Game. It reads the file's JSON
 * before parsing it, to refuse what it cannot draw and to load only the
 * decoders the file needs (ADR 0076).
 */
export class GltfModelBackend implements ModelBackend {
  private readonly files = new THREE.FileLoader().setResponseType('arraybuffer')
  private readonly loader = new GLTFLoader()

  /**
   * `renderer` is asked, and waited for, only by a file with KTX2 textures: they
   * stay compressed in a format its GPU has (ADR 0079). Without it they are
   * decoded to plain ones, which draw the same and take their full size.
   */
  constructor(private readonly renderer: ReadyRenderer = () => Promise.resolve(null)) {}

  async load(url: string): Promise<LoadedModel> {
    try {
      const data = await this.files.loadAsync(url)
      const document = documentOf(data)
      if (document) {
        refuseUnsupported(document, url)
        await addDecoders(this.loader, { document, url }, this.renderer)
      }
      const { scene, animations } = await this.loader.parseAsync(data, THREE.LoaderUtils.extractUrlBase(url))
      return { scene, animations }
    } catch (error: unknown) {
      throw asError(error, url)
    }
  }
}
