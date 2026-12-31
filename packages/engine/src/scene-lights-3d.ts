import { normalWorld } from 'three/tsl'
import * as THREE from 'three/webgpu'
import type { FrameComposer } from './lit-frame.js'
import { reportRejection } from './report-rejection.js'
import type { SceneSpace } from './scene-space.js'
import type { AmbientLight } from './scene-render-options.js'

/** The least that three lights: a triangle whose color reads the camera's view matrix, as every lit shader does. */
function litTriangle(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertNodeMaterial> {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3))
  const material = new THREE.MeshLambertNodeMaterial()
  material.colorNode = normalWorld
  const triangle = new THREE.Mesh(geometry, material)
  // It compiles wherever the camera looks.
  triangle.frustumCulled = false
  return triangle
}

/**
 * The Ambient Light of a 3D scene (ADR 0027): one `THREE.AmbientLight` the
 * Game owns, fed by `game.lighting.ambient` (`render.lighting.ambient` and the
 * runtime setter), color × intensity, full white when nothing says otherwise.
 * It is in the scene only while the live one is 3D; a 2D scene lights through
 * the light-map instead (ADR 0026).
 */
export class SceneAmbientLight3d {
  /** Made with the Game, so it is older than the lights of every scene: see prepare(). */
  private readonly light = new THREE.AmbientLight()
  private isPrepared = false

  constructor(private readonly scene: THREE.Scene) {}

  /** Adds, updates or removes the light for the live scene's space; called once per frame before it is drawn. */
  sync(space: SceneSpace, ambient: AmbientLight): void {
    if (space !== '3d') {
      this.light.removeFromParent()
      return
    }
    if (this.light.parent !== this.scene) this.scene.add(this.light)
    this.light.color.set(ambient.color)
    this.light.intensity = ambient.intensity
  }

  /**
   * Called before each frame of a 3D scene is drawn; only the first of the
   * Game does anything. three writes the lights of a shader, and the uniforms
   * they share with the camera, from the oldest to the newest. This light's and
   * the camera's outlive the scene: made as the first one is drawn, they would
   * come after its lights there and before them from the next scene on, and
   * every lit shader would be another text, to compile again (ADR 0080). So
   * this makes them first, compiling a triangle that is never drawn. When an
   * image is being prepared right then it cannot, and the first scene that
   * takes the place of this one compiles again.
   */
  prepare(renderer: THREE.WebGPURenderer, camera: THREE.Camera, frame: Pick<FrameComposer, 'compileNow'>): void {
    if (this.isPrepared) return
    this.isPrepared = true
    frame.compileNow(() => this.compileTriangle(renderer, camera))
  }

  private compileTriangle(renderer: THREE.WebGPURenderer, camera: THREE.Camera): Promise<void> {
    const triangle = litTriangle()
    const compiled = renderer.compileAsync(new THREE.Scene().add(this.light, triangle), camera)
    // three has read its scene by the time the call returns: the frame about to be drawn needs the light back.
    this.scene.add(this.light)
    const done = compiled.finally(() => {
      triangle.geometry.dispose()
      triangle.material.dispose()
    })
    reportRejection(done, 'first 3D shader')
    return done
  }
}
