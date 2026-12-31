import type * as THREE from 'three/webgpu'
import type { Game } from './game.js'
import { SceneEnvironment3d } from './scene-environment-3d.js'
import { SceneImages } from './scene-images.js'
import { SceneSky3d } from './scene-sky-3d.js'

/**
 * What surrounds the live 3D scene: its Environment Light and its sky, fed by
 * `game.lighting`. Neither turns the other on; they share the images both have
 * (ADR 0077).
 */
export class SceneSurroundings3d {
  private readonly environment: SceneEnvironment3d
  private readonly sky: SceneSky3d

  /** `resolveSession` resolves an image that a game gives the sky when the live scene's registry has no resolver. */
  constructor(private readonly game: Game, renderer: THREE.WebGPURenderer, resolveSession: (uri: string) => string) {
    const images = new SceneImages(game.assets)
    this.environment = new SceneEnvironment3d(game.scene, renderer, images)
    this.sky = new SceneSky3d(game.scene, images, (uri) => game.registry?.resolveAsset?.(uri) ?? resolveSession(uri))
  }

  /** Follows what the live scene has: called as its render block is adopted and once per frame before it is drawn. */
  sync(): void {
    const { environment, sky } = this.game.lighting
    this.environment.sync(environment)
    this.sky.sync(sky)
  }

  /** The live scene ended: frees what it had at once. */
  unload(): void {
    this.environment.unload()
    this.sky.unload()
  }

  /** Another scene is about to replace the live one: what it has waits for it. */
  beginReplacement(): void {
    this.environment.beginReplacement()
    this.sky.beginReplacement()
  }

  /** The new scene has its entities: frees what it did not take. */
  endReplacement(): void {
    this.environment.endReplacement()
    this.sky.endReplacement()
  }

  /** Frees everything: the Game is gone. */
  dispose(): void {
    this.environment.dispose()
    this.sky.dispose()
  }
}
