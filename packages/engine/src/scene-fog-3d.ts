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
 * A scene without a fog builds nothing here.
 */
export class SceneFog3d {
  private nodes: FogNodes | null = null

  constructor(private readonly scene: THREE.Scene) {}

  /** Follows the live scene's fog, null when it has none; called once per frame before it is drawn. */
  sync(declared: SceneFog | null): void {
    if (!declared) {
      this.remove()
      return
    }
    this.nodes ??= createFogNodes()
    this.adoptColor(this.nodes.color.value, declared.color)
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
    if (nodes && (scene.fogNode === nodes.linear || scene.fogNode === nodes.exponential)) scene.fogNode = null
  }

  /** The declared color or the background's; the last one it had over a background that is not a color. */
  private adoptColor(target: THREE.Color, declared: string | null): void {
    const { background } = this.scene
    if (declared !== null) target.set(declared)
    else if (background instanceof THREE.Color) adoptBackgroundColor(target, background)
  }
}
