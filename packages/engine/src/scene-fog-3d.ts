import { densityFogFactor, fog, rangeFogFactor, renderGroup, uniform } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { adoptBackgroundColor } from './render-output.js'
import type { FogKind, SceneFog } from './scene-render-options.js'

/** The fog of each kind, which three builds into every material it draws, and the values they read. */
interface FogNodes extends Record<FogKind, THREE.Node> {
  readonly color: THREE.UniformNode<'color', THREE.Color>
  readonly near: THREE.UniformNode<'float', number>
  readonly far: THREE.UniformNode<'float', number>
  readonly density: THREE.UniformNode<'float', number>
}

/**
 * The values are one per render, like those of three's own fog: three does not
 * write again the values an object has of its own while the object stands
 * still. Only what depends on the object's material is asked per object: added
 * light fades towards black, which adds nothing, because towards the fog's
 * color it would get brighter with the distance.
 */
function createFogNodes(): FogNodes {
  const color = uniform(new THREE.Color()).setGroup(renderGroup)
  const near = uniform(0).setGroup(renderGroup)
  const far = uniform(0).setGroup(renderGroup)
  const density = uniform(0).setGroup(renderGroup)
  const takesColor = uniform(1).onObjectUpdate(({ material }) => (material?.blending === THREE.AdditiveBlending ? 0 : 1))
  const shown = color.mul(takesColor)
  return { color, near, far, density, linear: fog(shown, rangeFogFactor(near, far)), exponential: fog(shown, densityFogFactor(density)) }
}

/** The least a fog takes from where it starts to where it is full, so its shader never divides by 0. */
const fullAfter = (near: number): number => near * 1.001 + 0.001

/**
 * The fog of a 3D scene (issue #476, ADR 0075), fed by `game.lighting.fog`:
 * `THREE.Scene.fogNode`, which three reads before `scene.fog`. It never touches
 * `scene.fog`, so a fog a game put there itself draws whenever this one is off.
 */
export class SceneFog3d {
  /**
   * Made with the Game, for the reason SceneAmbientLight3d.prepare() has: they outlive the scene, and three writes the
   * uniforms of a render from the oldest to the newest, so they have to be older than those of any scene's shadows.
   */
  private readonly nodes = createFogNodes()
  /** The last background color the scene had, as the canvas stores it: black, which three clears with, if it never had one. */
  private readonly background = new THREE.Color(0x000000)

  /** `scene` already has the background color its fog takes if a game puts something else there before the first frame. */
  constructor(private readonly scene: THREE.Scene) {
    this.watchBackground()
  }

  /** Follows the live scene's fog, null when it has none; called once per frame before it is drawn. */
  sync(declared: SceneFog | null): void {
    this.watchBackground()
    if (!declared) {
      this.remove()
      return
    }
    if (declared.color === null) adoptBackgroundColor(this.nodes.color.value, this.background)
    else this.nodes.color.value.set(declared.color)
    if (declared.kind === 'linear') {
      this.nodes.near.value = declared.near
      this.nodes.far.value = Math.max(declared.far, fullAfter(declared.near))
    } else {
      this.nodes.density.value = declared.density
    }
    this.scene.fogNode = this.nodes[declared.kind]
  }

  /** Takes this fog off the scene, and no other. */
  private remove(): void {
    const { nodes, scene } = this
    if (scene.fogNode === nodes.linear || scene.fogNode === nodes.exponential) scene.fogNode = null
  }

  /** Every frame, with a fog or without: over a background that is not a color, a fog that starts later takes the last one that was. */
  private watchBackground(): void {
    const { background } = this.scene
    if (background instanceof THREE.Color) this.background.copy(background)
  }
}
