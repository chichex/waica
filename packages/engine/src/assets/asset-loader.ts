import * as THREE from 'three/webgpu'
import { assetName } from './asset-names.js'
import { HeightmapPngError, type HeightmapImage } from './heightmap-png.js'
import { heightmapRequest, loadWeightMap } from './heightmap-source.js'
import { weightMapTexture } from './weight-map-texture.js'
import type { ReadyRenderer } from './glb-decoders.js'
import { GltfModelBackend, type ModelBackend } from './model-backend.js'
import type { RetargetedClips } from '../animation/retarget-clip.js'
import { ModelCache, type ClipsHandle, type ModelHandle, type RetargetRequest } from './model-cache.js'
import type { ModelGeometry } from './model-geometry.js'
import { ThreeTextureBackend, type TextureBackend } from './texture-backend.js'
import { reportRejection } from '../report-rejection.js'

/** `game.assets.status`: a fresh snapshot of the caches' counters, textures and models together, cumulative for the Game. */
export interface AssetStatus {
  /** Requested URLs that have not settled yet. */
  pending: number
  /** Loads whose image or model arrived: one per URL, and one more each time a released image is asked for again. */
  loaded: number
  /** Loads that failed — recorded, warned once, and never retried unless `release()` forgets the image. */
  failed: number
}

export type TextureOutcome = 'loaded' | 'failed'

/** What `game.assets.texture(url)` hands out: a clone of the caller's own, and when the image settled. */
export interface TextureHandle {
  texture: THREE.Texture
  settled: Promise<TextureOutcome>
}

/** What draws images, as `prepare()` and `release()` reach it: `Game` wires its Sprite Batches, which own the textures its components show, and its renderer. */
export interface SpriteArt {
  /** Resolves to whether the renderer can upload and compile, once it settled; `game.ready()` reports a failed one. */
  ready(): Promise<boolean>
  /** Uploads the texture of the rectangle batch of `url` with that `pixelArt` and compiles the sprite shader; counts as using it until it settles. */
  prepare(url: string, pixelArt: boolean): Promise<void>
  /** How many clones of `url` it holds that nothing shows. */
  idleClones(url: string): number
  /** Disposes those clones and what was compiled for them. */
  releaseIdle(url: string): void
}

export interface AssetLoaderOptions {
  /** Replaces the real `THREE.TextureLoader` implementation (ADR 0013); defaults to it. */
  backend?: TextureBackend
  /** Replaces the real `GLTFLoader` implementation behind `model()`; defaults to it. */
  models?: ModelBackend
  /** What the real implementation behind `model()` asks for the formats of the GPU, for a glb with KTX2 textures (ADR 0079). */
  renderer?: ReadyRenderer
  /**
   * Resolves a uri for `preload()` the way the scene loader resolves every
   * prefab's string prop (`resolveProps` in scene.ts). Looked up on every
   * call: `Game` wires this to its registered scene catalog, which survives
   * `unloadScene()`. Defaults to identity, so an already-resolved or
   * unresolvable uri passes through unchanged either way.
   */
  resolveAsset?: (uri: string) => string
  /** Without it (a loader with no Game) `prepare()` only loads. */
  sprites?: SpriteArt
}

interface CacheEntry {
  /** The one texture per URL that owns the image; consumers only ever get clones of it. */
  base: THREE.Texture
  /** Clones handed out by `texture()` and not disposed yet. */
  clones: number
  outcome: TextureOutcome | null
  settled: Promise<TextureOutcome>
  /** Resolves when `release()` or `dispose()` disposes `base`: the entry counts as pending no more, settled or not. */
  forgotten: Promise<unknown>
}

type LoadAttempt =
  | { outcome: 'loaded'; texture: THREE.Texture }
  | { outcome: 'failed'; warn: () => void }

/**
 * Not `base.clone()`: `Texture.copy` sets `needsUpdate`, which marks the
 * clone uploadable while the image may still be missing. Sharing the Source
 * and mirroring `version` instead marks it exactly when the base is. The
 * clones share the decoded image, not its upload: three keeps one GPU
 * texture per Texture object, so each clone that is drawn uploads the image
 * again. That is why the engine's components draw no clone of their own but
 * a Sprite Batch's: one per image and `pixelArt` for all that show it
 * (`SpriteBatches.hold`, ADR 0024), except a batched Sprite with
 * `shape: 'circle'`, whose batch has a clone, and so an upload, apart.
 * A decorative clone inherits the base's colour space and sets its own
 * sampling. A weight map always uses the same data format and sampling.
 */
function cloneOf(base: THREE.Texture): THREE.Texture {
  const clone = base instanceof THREE.DataTexture ? weightMapTexture() : new THREE.Texture()
  clone.source = base.source
  clone.colorSpace = base.colorSpace
  clone.version = base.version
  return clone
}

const imageKey = (url: string): string => `image:${url}`
const weightKey = (url: string): string => `weights:${url}`
const WEIGHT_MAP_DEADLINE_MS = 15_000

/** Whether a url or uri ends in one of `extensions`, ignoring a query string or fragment. */
function hasExtension(url: string, ...extensions: string[]): boolean {
  const path = (url.split(/[?#]/, 1)[0] ?? '').toLowerCase()
  return extensions.some((extension) => path.endsWith(extension))
}

/** Whether a resolved uri names a glTF file: `.glb` or `.gltf`. */
function isModelUrl(url: string): boolean {
  return hasExtension(url, '.glb', '.gltf')
}

/** The warning for an image that did not load. A loose KTX2 says why: the engine reads such a texture, but only inside a glb (ADR 0079). */
function failedImage(url: string): string {
  const name = assetName(url)
  if (!hasExtension(name, '.ktx2')) return `[waica] assets: failed to load "${name}"`
  return `[waica] assets: failed to load "${name}": a KTX2 texture works only inside a glb; use a PNG, JPEG or WebP image here`
}

/**
 * Whether an asked-for uri is a model: by its resolved url, or by the uri as written when the resolver hands back a
 * url with no extension (a blob: or data: one).
 */
function namesModel(uri: string, url: string): boolean {
  return isModelUrl(uri) || isModelUrl(url)
}

/**
 * The engine's asset cache (`game.assets`, ADR 0019), with one backend load
 * and one base texture per URL and use (decorative image or weight map), kept until the
 * game releases an image with `release()` or the Game is disposed.
 * `ready()` is the **Assets Ready** signal — a promise beside the
 * synchronous scene load — and a failed image is recorded, not thrown, so it
 * never breaks a host or a Run Session that awaits it. `unloadScene()` releases
 * only the images of a scene's Environment Light and sky; `dispose()` empties the cache.
 */
export class AssetLoader {
  private readonly backend: TextureBackend
  private readonly models: ModelCache
  private readonly resolveAsset: (uri: string) => string
  private readonly sprites: SpriteArt | undefined
  private readonly entries = new Map<string, CacheEntry>()
  /** Work other than a texture or a model that counts as an asset (the physics module), until it settles. */
  private readonly tracked = new Set<Promise<void>>()
  private pendingCount = 0
  private loadedCount = 0
  private failedCount = 0

  constructor(options: AssetLoaderOptions = {}) {
    this.backend = options.backend ?? new ThreeTextureBackend()
    this.models = new ModelCache(options.models ?? new GltfModelBackend(options.renderer))
    this.resolveAsset = options.resolveAsset ?? ((uri) => uri)
    this.sprites = options.sprites
  }

  /** A fresh object on every read: `pending` is current, `loaded` and `failed` only grow until `dispose()`. */
  get status(): AssetStatus {
    const models = this.models.counts
    return {
      pending: this.pendingCount + models.pending,
      loaded: this.loadedCount + models.loaded,
      failed: this.failedCount + models.failed,
    }
  }

  /**
   * Requests `url` — already resolved by `resolveProps` — and returns a
   * clone of its base right away, so a mesh exists before the image arrives,
   * plus the settlement of that URL, which also fires on a cache hit. The
   * clone is the caller's alone, to filter, repeat, offset and dispose: drawn,
   * it uploads the image again, apart from what the components share.
   */
  texture(url: string, diagnosticLabel?: string): TextureHandle {
    return this.hold(this.request(url, diagnosticLabel))
  }

  /** @internal A project PNG used as linear weights, never as a decorative texture. */
  weightMap(ref: string, resolve = this.resolveAsset): TextureHandle {
    const { url, label } = heightmapRequest(ref, resolve)
    return this.hold(this.requestTexture(weightKey(url ?? label), weightMapTexture, (base) => {
      const abort = new AbortController()
      base.addEventListener('dispose', () => abort.abort())
      return this.attempt(async () => {
        const timeout = setTimeout(() => abort.abort(), WEIGHT_MAP_DEADLINE_MS)
        try {
          return weightMapTexture(await loadWeightMap(url, abort.signal))
        } finally {
          clearTimeout(timeout)
        }
      }, (error) => {
        const why = error instanceof HeightmapPngError ? error.message : 'could not read project PNG'
        console.warn(`[waica] assets: failed to load weight map "${label}": ${why}`)
      })
    }))
  }

  private hold(entry: CacheEntry): TextureHandle {
    const texture = cloneOf(entry.base)
    entry.clones += 1
    const onDispose = (): void => {
      // Once per clone, however many times it is disposed.
      texture.removeEventListener('dispose', onDispose)
      entry.clones -= 1
    }
    texture.addEventListener('dispose', onDispose)
    if (entry.outcome === null) {
      // Chained here, before the consumer chains its own continuation on
      // `settled`, so the clone is uploadable by the time that one runs.
      reportRejection(entry.settled.then((outcome) => {
        if (outcome === 'loaded') texture.version = entry.base.version
      }), 'texture upload')
    }
    return { texture, settled: entry.settled }
  }

  /**
   * The consumer entry for glTF (Model): requests `url` — already resolved
   * by `resolveProps` — and returns at once a root that fills with the
   * consumer's own clone of the parsed file when it settles, with the file's
   * animation clips. One backend load per URL, kept for the Game's life.
   */
  model(url: string): ModelHandle {
    return this.models.handle(url)
  }

  /** @internal The decoded source for a Model with a heightmap; its mesh is fitted by the instance. */
  heightmap(ref: string, resolve = this.resolveAsset): Promise<HeightmapImage | null> {
    return this.models.heightmap(heightmapRequest(ref, resolve))
  }

  /** Preload heightmap PNGs through the registered scene catalog, without creating their meshes. */
  async preloadHeightmaps(refs: readonly string[]): Promise<void> {
    await Promise.all(refs.map((ref) => this.heightmap(ref)))
  }

  /**
   * The clips alone of a glTF, for an Animator's animation files: `url` comes
   * resolved and loads once, as for `model()`, but no scene is cloned.
   */
  clips(url: string): ClipsHandle {
    return this.models.clips(url)
  }

  /**
   * The triangles of a glTF as it is drawn, in its built pose, for what needs
   * its shape (issue #466: a Collider of shape `mesh` or `hull`): `url` comes
   * resolved. Null while the file loads, or if nothing asked for it; none for
   * a file that failed, draws no triangles or is damaged. Read once per file
   * and shared, so read it and do not change it.
   */
  modelGeometry(url: string): ModelGeometry | null {
    return this.models.geometry(url)
  }

  /**
   * The clips of a loaded animation file turned into clips of a loaded Model's
   * skeleton by a bone map (issue #449), for an Animator: converted once and
   * shared by every character with the same Model, file and map.
   */
  retargetedClips(request: RetargetRequest): RetargetedClips {
    return this.models.retargeted(request)
  }

  /**
   * Counts `work` as an asset (the physics module is one): `pending` is one
   * higher until it settles, then `loaded` or, when it rejects, `failed` with
   * one warning naming `label`. Assets Ready waits for it. Never rejects.
   */
  track(work: Promise<unknown>, label: string): void {
    this.pendingCount += 1
    const settled: Promise<void> = work.then(
      () => this.settleTracked(settled, 'loaded'),
      (error: unknown) => {
        console.warn(`[waica] assets: failed to load "${label}"`, error)
        this.settleTracked(settled, 'failed')
      },
    )
    this.tracked.add(settled)
  }

  /**
   * Requests every uri ahead of time, each resolved through the registered
   * scene catalog: a `.glb` or `.gltf` goes to the model cache, anything
   * else to the texture cache. Resolves once all of them settled, failures
   * included — a failure still only warns once, the same as a component's
   * request.
   */
  async preload(uris: string[]): Promise<void> {
    await Promise.all(
      uris.map((uri) => {
        const url = this.resolveAsset(uri)
        return namesModel(uri, url) ? this.models.preload(url) : this.request(url).settled
      }),
    )
  }

  /**
   * Leaves every image ready to draw, so the frame a batched sprite first
   * shows it in neither uploads a texture nor compiles a shader: loads it as
   * `preload()` does, uploads it and compiles the sprite shader. The cost is
   * paid here, so call it behind a loading screen. The upload also serves
   * sprites with batching off, tilemaps and particles, which may still compile
   * a shader of their own. `pixelArt` must be that of what shows the image
   * (`true` by default in AnimatedSprite and Tilemap, `false` in Sprite and
   * ParticleEmitter), or it uploads again with the other filtering. A batched
   * Sprite with `shape: 'circle'` uploads apart too. An image that fails, or
   * is released before it is ready, is left as it is. A model is ignored with
   * a warning.
   */
  async prepare(uris: string[], { pixelArt }: { pixelArt: boolean }): Promise<void> {
    await Promise.all(this.imageUrls(uris, 'prepare').map((url) => this.prepareImage(url, pixelArt)))
  }

  /**
   * Frees every image nothing uses, its GPU memory included, and forgets it:
   * asked for again, it loads again. One that is still in use — a live sprite,
   * tilemap or emitter, or a `prepare()` already uploading or compiling it —
   * stays, with a warning; nothing is left pending, so release it again once
   * nothing uses it. One that is still loading is dropped, and a `prepare()`
   * waiting for it prepares nothing. A model is ignored with a warning.
   */
  release(uris: string[]): void {
    for (const url of this.imageUrls(uris, 'release')) this.releaseTexture(imageKey(url), url)
    for (const uri of uris) {
      const { url, label } = heightmapRequest(uri, this.resolveAsset)
      this.releaseTexture(weightKey(url ?? uri))
      if (url === null) this.releaseTexture(weightKey(label))
    }
  }

  /**
   * Assets Ready: resolves the first time `pending` is 0 after the call —
   * at once when nothing is pending, otherwise once every URL requested
   * before or while waiting has settled or was released. Never rejects. Resolves after the
   * `settled` continuations consumers chained before the call, so a host
   * that does `await game.assets.ready()` then `game.start()` renders its
   * first frame with the textures in place.
   */
  async ready(): Promise<void> {
    while (this.status.pending > 0) {
      const inFlight = [...this.entries.values()].filter((entry) => entry.outcome === null)
      const images = inFlight.map((entry) => Promise.race([entry.settled, entry.forgotten]))
      await Promise.all([...images, ...this.models.inFlight(), ...this.tracked])
    }
  }

  /** Disposes every cached base exactly once and forgets everything; called by `Game.dispose()`. */
  dispose(): void {
    for (const entry of this.entries.values()) entry.base.dispose()
    this.models.dispose()
    this.entries.clear()
    this.tracked.clear()
    this.pendingCount = 0
    this.loadedCount = 0
    this.failedCount = 0
  }

  private settleTracked(settled: Promise<void>, outcome: TextureOutcome): void {
    // A dispose() in flight already forgot it and reset the counters.
    if (!this.tracked.delete(settled)) return
    this.pendingCount -= 1
    if (outcome === 'loaded') this.loadedCount += 1
    else this.failedCount += 1
  }

  /** The resolved URLs of the images among `uris`; a model is left out with a warning naming `method`. */
  private imageUrls(uris: string[], method: 'prepare' | 'release'): string[] {
    return uris.flatMap((uri) => {
      const url = this.resolveAsset(uri)
      if (!namesModel(uri, url)) return [url]
      console.warn(`[waica] assets: ${method}() takes images only; ignoring the model "${uri}"`)
      return []
    })
  }

  private async prepareImage(url: string, pixelArt: boolean): Promise<void> {
    const entry = this.request(url)
    if ((await Promise.race([entry.settled, entry.forgotten])) === 'failed') return
    if (!this.sprites || !(await this.sprites.ready())) return
    // Released, or the Game disposed, during either wait.
    if (this.entries.get(imageKey(url)) !== entry) return
    await this.sprites.prepare(url, pixelArt)
  }

  private releaseTexture(key: string, decorativeUrl?: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    const idle = decorativeUrl === undefined ? 0 : this.sprites?.idleClones(decorativeUrl) ?? 0
    if (entry.clones > idle) {
      const name = decorativeUrl === undefined ? 'a ground weight map' : `"${decorativeUrl}"`
      console.warn(`[waica] assets: ${name} is still in use, so release() kept it; release it again once nothing uses it`)
      return
    }
    if (decorativeUrl !== undefined) this.sprites?.releaseIdle(decorativeUrl)
    entry.base.dispose()
    this.entries.delete(key)
    // Still loading: its settlement counts nowhere now (`load`).
    if (entry.outcome === null) this.pendingCount -= 1
  }

  private request(url: string, label?: string): CacheEntry {
    const base = () => {
      const texture = new THREE.Texture()
      texture.colorSpace = THREE.SRGBColorSpace
      return texture
    }
    return this.requestTexture(imageKey(url), base, () => this.attempt(() => this.backend.load(url), (error) => {
      if (label === undefined) console.warn(failedImage(url), error)
      else console.warn(`[waica] assets: failed to load ground texture "${label}"`)
    }))
  }

  private requestTexture(key: string, makeBase: () => THREE.Texture, run: (base: THREE.Texture) => Promise<LoadAttempt>): CacheEntry {
    const existing = this.entries.get(key)
    if (existing) return existing
    const base = makeBase()
    const forgotten = new Promise((resolve) => base.addEventListener('dispose', resolve))
    const entry: CacheEntry = { base, clones: 0, outcome: null, settled: Promise.resolve('failed'), forgotten }
    // Registered and counted before the backend runs, so a backend that
    // throws synchronously still settles this very entry.
    this.entries.set(key, entry)
    this.pendingCount += 1
    entry.settled = this.load(key, entry, run(base))
    return entry
  }

  private async load(key: string, entry: CacheEntry, work: Promise<LoadAttempt>): Promise<TextureOutcome> {
    const attempt = await work
    // A release() or dispose() in flight already forgot this entry and
    // disposed its base: nothing to write, warn about or count. Only the
    // settlement is still owed, so a consumer awaiting it never hangs; it
    // reports what the backend did.
    if (this.entries.get(key) !== entry) return attempt.outcome
    if (attempt.outcome === 'loaded') {
      // The image lands on the base's Source, which every clone shares.
      entry.base.image = attempt.texture.image
      entry.base.needsUpdate = true
      this.loadedCount += 1
    } else {
      attempt.warn()
      this.failedCount += 1
    }
    entry.outcome = attempt.outcome
    this.pendingCount -= 1
    return attempt.outcome
  }

  /** One backend load as an outcome, never a rejection — a backend that throws synchronously included. */
  private async attempt(run: () => Promise<THREE.Texture>, warn: (error: unknown) => void): Promise<LoadAttempt> {
    try {
      return { outcome: 'loaded', texture: await run() }
    } catch (error: unknown) {
      return { outcome: 'failed', warn: () => warn(error) }
    }
  }
}
