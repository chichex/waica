import { backgroundRotation, cubeTexture, equirectUV, normalWorldGeometry, texture } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { haveArrived, SceneImageHolder, type HeldImages, type SceneImages } from './scene-images.js'
import type { SceneSky } from './scene-render-options.js'

/** What three draws behind everything else, and the texture it reads. */
interface SkyPicture {
  readonly node: THREE.Node
  readonly texture: THREE.Texture
}

/** What one sky holds until it is freed. */
interface HeldSky extends HeldImages {
  /** Undefined until every image arrived; null when they are six that make no cube map. */
  picture: SkyPicture | null | undefined
}

/** What the scene had for a background before its sky, besides the color, which stays. */
interface OwnBackground {
  readonly node: THREE.Node | null
  readonly turn: number
  readonly intensity: number
}

/** The direction each pixel of the background looks in, turned by `scene.backgroundRotation`. */
const lookedAt = (): THREE.Node<'vec3'> => backgroundRotation.mul(normalWorldGeometry).xyz

/** three reads a background at its full size alone: smaller copies of it would only take memory. */
function withoutMipmaps(image: THREE.Texture): void {
  image.generateMipmaps = false
  image.minFilter = THREE.LinearFilter
}

function equirectangularPicture(image: THREE.Texture): SkyPicture {
  withoutMipmaps(image)
  // Where the two ends of the image meet each one blends with the other, so no line shows.
  image.wrapS = THREE.RepeatWrapping
  return { node: texture(image, equirectUV(lookedAt())), texture: image }
}

/** The six sides of a cube map, in three's order; null, with a warning, when they are not square and of one size: WebGPU takes no others. */
function cubeMapPicture(sides: readonly THREE.Texture[]): SkyPicture | null {
  const sizes = new Set(sides.map(({ width, height }) => `${width}x${height}`))
  const [first] = sides
  if (!first || sizes.size > 1 || first.width !== first.height) {
    console.warn(`[waica] lighting.sky: the six images of a cube map must be square and of the same size; got ${[...sizes].join(', ')}`)
    return null
  }
  const cube = new THREE.CubeTexture(sides.map(({ image }) => image))
  cube.colorSpace = first.colorSpace
  withoutMipmaps(cube)
  cube.needsUpdate = true
  return { node: cubeTexture(cube, lookedAt()), texture: cube }
}

function pictureOf(images: readonly THREE.Texture[]): SkyPicture | null {
  const [image, ...others] = images
  return image && others.length === 0 ? equirectangularPicture(image) : cubeMapPicture(images)
}

/** The images a sky comes from: one, six, or none while nothing was chosen for it. */
function imagesOf({ image, faces }: SceneSky): readonly string[] {
  return faces ?? (image === null ? [] : [image])
}

/**
 * The sky of a 3D scene (issue #481, ADR 0077), fed by `game.lighting.sky`:
 * `THREE.Scene.backgroundNode`, which three draws before `scene.background`,
 * turned with the camera, never moved by it, and with no fog. It never touches
 * `scene.background`, so that color shows while the images load or when one
 * fails, and a fog with no color of its own takes it. A scene without a sky
 * builds nothing here.
 */
export class SceneSky3d extends SceneImageHolder<HeldSky> {
  /** Null while the scene shows no sky. */
  private own: OwnBackground | null = null

  constructor(
    private readonly scene: THREE.Scene,
    images: SceneImages,
    private readonly resolveAsset: (uri: string) => string,
  ) {
    super(images)
  }

  /**
   * Follows the live scene's sky, null when it has none: called as its render
   * block is adopted, so Assets Ready counts the images, and once per frame
   * before it is drawn. It frees the images it had when they changed or are gone.
   */
  sync(sky: SceneSky | null): void {
    const images = sky ? imagesOf(sky) : []
    if (!sky || images.length === 0) {
      this.unload()
      return
    }
    const held = this.hold(images.map((uri) => this.resolveAsset(uri)))
    if (held.picture === undefined && haveArrived(held)) held.picture = pictureOf(held.textures)
    if (held.picture) this.show(held.picture.node, sky)
  }

  protected override adopt(images: HeldImages): HeldSky {
    return { ...images, picture: undefined }
  }

  protected override detach(): void {
    const { scene, own } = this
    if (!own) return
    this.own = null
    scene.backgroundNode = own.node
    scene.backgroundRotation.y = own.turn
    scene.backgroundIntensity = own.intensity
  }

  protected override disposeMade({ picture }: HeldSky): void {
    picture?.texture.dispose()
  }

  private show(node: THREE.Node, { rotation, intensity }: SceneSky): void {
    const { scene } = this
    this.own ??= { node: scene.backgroundNode ?? null, turn: scene.backgroundRotation.y, intensity: scene.backgroundIntensity }
    scene.backgroundNode = node
    scene.backgroundRotation.y = THREE.MathUtils.degToRad(rotation)
    scene.backgroundIntensity = intensity
  }
}
