import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import * as THREE from 'three/webgpu'
import type { AssetLoader } from './assets/asset-loader.js'
import type { EnvironmentLight } from './scene-render-options.js'

/** What one environment holds until it is freed. */
interface HeldEnvironment {
  /** The url of its image; null for the neutral environment. */
  readonly image: string | null
  /** Its own clone of the image, which keeps it in `game.assets`; null for the neutral environment. */
  readonly texture: THREE.Texture | null
  /** The light materials read, prefiltered; null until the image arrived and the renderer can draw. */
  target: THREE.CubeRenderTarget | null
}

/** The neutral indoor environment: the room three ships, which needs no file. */
function prefilterRoom(generator: THREE.PMREMGenerator): THREE.CubeRenderTarget {
  const room = new RoomEnvironment()
  try {
    return generator.fromScene(room)
  } finally {
    room.dispose()
  }
}

/** An equirectangular image, or the neutral room without one, as the cube map lit materials read: a blurrier level per roughness. */
function prefilter(renderer: THREE.WebGPURenderer, image: THREE.Texture | null): THREE.CubeRenderTarget {
  const generator = new THREE.PMREMGenerator(renderer)
  try {
    return image ? generator.fromEquirectangular(image) : prefilterRoom(generator)
  } finally {
    generator.dispose()
  }
}

/**
 * The Environment Light of a 3D scene (issue #447), fed by
 * `game.lighting.environment`: `THREE.Scene.environment`, which three's
 * standard and physical materials alone read. It adds to every other light and
 * casts no shadow. A scene that declares none builds nothing here.
 *
 * What it holds goes with its scene, its image in `game.assets` included. Only
 * when `loadScene` replaces a scene does that wait, between beginReplacement()
 * and endReplacement(), so a next scene with the same image takes it as it is.
 * Known limit: if that load throws, it waits for the next one or for dispose().
 */
export class SceneEnvironment3d {
  private current: HeldEnvironment | null = null
  /** The environment of the scene being replaced. */
  private replaced: HeldEnvironment | null = null

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGPURenderer,
    private readonly assets: AssetLoader,
  ) {}

  /**
   * Follows what the live scene declares: called as its render block is
   * adopted, so Assets Ready counts the image, and once per frame before it is
   * drawn. It frees the environment it had when the image changed or is gone.
   */
  sync(environment: EnvironmentLight | null): void {
    if (!environment) {
      this.unload()
      return
    }
    const held = this.hold(environment.image)
    if (!held.target && this.canPrefilter(held)) held.target = prefilter(this.renderer, held.texture)
    if (!held.target) return
    this.scene.environment = held.target.texture
    this.scene.environmentIntensity = environment.intensity
  }

  /** Frees the live environment at once: its scene ended. */
  unload(): void {
    this.free(this.detach())
  }

  /** Another scene is about to replace the live one: what the environment holds waits for it. */
  beginReplacement(): void {
    this.endReplacement()
    this.replaced = this.detach()
  }

  /** The new scene has its entities: frees what it did not take, unless one of them shows the image. */
  endReplacement(): void {
    this.free(this.replaced)
    this.replaced = null
  }

  /** Frees everything: the Game is gone. */
  dispose(): void {
    this.unload()
    this.endReplacement()
  }

  /** The environment of `image`: the live one, the replaced scene's, or a new one that starts loading it. */
  private hold(image: string | null): HeldEnvironment {
    if (this.current?.image === image) return this.current
    this.unload()
    if (this.replaced?.image === image) {
      this.current = this.replaced
      this.replaced = null
      return this.current
    }
    this.current = { image, texture: image === null ? null : this.assets.texture(image).texture, target: null }
    return this.current
  }

  /** The renderer draws and the image, if any, arrived: the loader moves a clone's version only then, so a failed one never does. */
  private canPrefilter({ texture }: HeldEnvironment): boolean {
    return this.renderer.hasInitialized() && texture?.version !== 0
  }

  /** Takes the live environment off the scene, still holding what it holds. */
  private detach(): HeldEnvironment | null {
    const held = this.current
    if (!held) return null
    this.current = null
    this.scene.environment = null
    this.scene.environmentIntensity = 1
    return held
  }

  private free(held: HeldEnvironment | null): void {
    held?.target?.dispose()
    held?.texture?.dispose()
    if (held?.image) this.assets.release([held.image])
  }
}
