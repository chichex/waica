import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import * as THREE from 'three/webgpu'
import { haveArrived, SceneImageHolder, type HeldImages, type SceneImages } from './scene-images.js'
import type { EnvironmentLight } from './scene-render-options.js'

/** What one environment holds until it is freed: its image, or none for the neutral one. */
interface HeldEnvironment extends HeldImages {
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
function prefilter(renderer: THREE.WebGPURenderer, image: THREE.Texture | undefined): THREE.CubeRenderTarget {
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
 */
export class SceneEnvironment3d extends SceneImageHolder<HeldEnvironment> {
  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGPURenderer,
    images: SceneImages,
  ) {
    super(images)
  }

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
    const held = this.hold(environment.image === null ? [] : [environment.image])
    if (!held.target && this.renderer.hasInitialized() && haveArrived(held)) held.target = prefilter(this.renderer, held.textures[0])
    if (!held.target) return
    this.scene.environment = held.target.texture
    this.scene.environmentIntensity = environment.intensity
  }

  protected override adopt(images: HeldImages): HeldEnvironment {
    return { ...images, target: null }
  }

  protected override detach(): void {
    this.scene.environment = null
    this.scene.environmentIntensity = 1
  }

  protected override disposeMade({ target }: HeldEnvironment): void {
    target?.dispose()
  }
}
