import type * as THREE from 'three/webgpu'
import type { AssetLoader } from './assets/asset-loader.js'

/** The images something of a 3D scene is made from: their urls and, in the same order, a clone of its own of each. */
export interface HeldImages {
  readonly urls: readonly string[]
  readonly textures: readonly THREE.Texture[]
}

/** Whether every image arrived: the loader moves a clone's version only then, so a failed one never does. */
export function haveArrived({ textures }: HeldImages): boolean {
  return textures.every(({ version }) => version !== 0)
}

/**
 * The images the Environment Light and the sky of a 3D scene hold in
 * `game.assets`, counted by url and shared by both (ADR 0077): one that both
 * have, or two sides of a cube map, is released once, by the last that has it.
 */
export class SceneImages {
  private readonly holders = new Map<string, number>()

  constructor(private readonly assets: AssetLoader) {}

  /** Starts loading each image that is not loaded yet. */
  hold(urls: readonly string[]): HeldImages {
    const textures = urls.map((url) => {
      this.holders.set(url, (this.holders.get(url) ?? 0) + 1)
      return this.assets.texture(url).texture
    })
    return { urls, textures }
  }

  free({ urls, textures }: HeldImages): void {
    for (const texture of textures) texture.dispose()
    for (const url of urls) {
      const left = (this.holders.get(url) ?? 1) - 1
      if (left > 0) this.holders.set(url, left)
      else {
        this.holders.delete(url)
        this.assets.release([url])
      }
    }
  }
}

const isSameList = (one: readonly string[], other: readonly string[]): boolean =>
  one.length === other.length && one.every((url, index) => url === other[index])

/**
 * What the Environment Light and the sky of a 3D scene have in common: they are
 * made from images and go with their scene, their images in `game.assets`
 * included. Only when `loadScene` replaces a scene does that wait, between
 * beginReplacement() and endReplacement(), so a next scene with the same images
 * takes what was made from them as it is.
 * Known limit: if that load throws, it waits for the next one or for dispose().
 */
export abstract class SceneImageHolder<Held extends HeldImages> {
  private current: Held | null = null
  /** What the scene being replaced had. */
  private replaced: Held | null = null

  constructor(private readonly images: SceneImages) {}

  /** What will be made from images that may still be loading. */
  protected abstract adopt(images: HeldImages): Held

  /** Takes off the three scene what it has now. */
  protected abstract detach(): void

  /** Frees what was made from the images, but not the images. */
  protected abstract disposeMade(held: Held): void

  /** Frees the live one at once: its scene ended. */
  unload(): void {
    this.free(this.leave())
  }

  /** Another scene is about to replace the live one: what it has waits for it. */
  beginReplacement(): void {
    this.endReplacement()
    this.replaced = this.leave()
  }

  /** The new scene has its entities: frees what it did not take, but an image that one of them shows. */
  endReplacement(): void {
    this.free(this.replaced)
    this.replaced = null
  }

  /** Frees everything: the Game is gone. */
  dispose(): void {
    this.unload()
    this.endReplacement()
  }

  /** What is made from the images of `urls`: the live one, the replaced scene's, or a new one that starts loading them. */
  protected hold(urls: readonly string[]): Held {
    if (this.current && isSameList(this.current.urls, urls)) return this.current
    const old = this.leave()
    const next = this.takeReplaced(urls) ?? this.adopt(this.images.hold(urls))
    this.current = next
    // Only now: an image that both have does not load again.
    this.free(old)
    return next
  }

  private takeReplaced(urls: readonly string[]): Held | null {
    const { replaced } = this
    if (!replaced || !isSameList(replaced.urls, urls)) return null
    this.replaced = null
    return replaced
  }

  /** Takes the live one off the scene, still holding what it holds. */
  private leave(): Held | null {
    const held = this.current
    if (!held) return null
    this.current = null
    this.detach()
    return held
  }

  private free(held: Held | null): void {
    if (!held) return
    this.disposeMade(held)
    this.images.free(held)
  }
}
