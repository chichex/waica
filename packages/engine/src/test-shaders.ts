// Test support for the tests of what a shader holds, excluded from builds: the shaders that the installed three builds, on
// both Render Backends. Building one needs no GPU, and what three cannot build throws here; compiling what it built takes a
// browser, and the end-to-end checks do it. A test file that uses it does not mock three's renderer.
import * as THREE from 'three/webgpu'
import { vi } from 'vitest'
import { drawStraightToCanvas, mapUvPerVertex } from './render-output.js'

/** The slice of three's NodeBuilder a build needs filled in, as its renderer does before each one. */
export interface ShaderBuilder {
  scene: THREE.Scene
  material: THREE.Material
  camera: THREE.Camera
  lightsNode: unknown
  readonly context: Record<string, unknown>
  readonly vertexShader: string
  readonly fragmentShader: string
  /** The nodes that draw something of their own before what this shader draws. */
  readonly updateBeforeNodes: readonly { updateBefore(frame: { renderer: THREE.WebGPURenderer }): unknown }[]
  build(): void
}

/** What a shader is built for. */
export type Drawn = Pick<ShaderBuilder, 'scene' | 'material' | 'camera'> & { readonly object: THREE.Object3D }

interface BuildingRenderer {
  readonly backend: { createNodeBuilder(object: THREE.Object3D, renderer: unknown): ShaderBuilder }
  readonly lighting: { getNode(scene: THREE.Scene, camera: THREE.Camera): { setLights(lights: THREE.Light[]): unknown } }
}

/** A renderer set up as the engine's, which never starts: it answers for the features three asks it about. */
export function buildingRenderer(forceWebGL: boolean): THREE.WebGPURenderer {
  const renderer = new THREE.WebGPURenderer({ canvas: document.createElement('canvas'), forceWebGL })
  renderer.highPrecision = true
  drawStraightToCanvas(renderer)
  mapUvPerVertex(renderer)
  // What three takes for a renderer with no bind groups to share.
  Object.assign(renderer, { _bindings: undefined })
  vi.spyOn(renderer, 'hasFeature').mockReturnValue(false)
  vi.spyOn(renderer, 'hasCompatibility').mockReturnValue(true)
  // On WebGL2 it goes straight to the context, which this renderer never gets.
  vi.spyOn(renderer, 'setScissorTest').mockImplementation(() => {})
  return renderer
}

/** The shader of `object` in `material`, under an Ambient Light and a Sun, in the fog of the scene when it has one. */
export function builtFor(renderer: THREE.WebGPURenderer, { object, scene, material, camera }: Drawn): ShaderBuilder {
  const { backend, lighting } = renderer as unknown as BuildingRenderer
  const lights = lighting.getNode(scene, camera)
  lights.setLights([new THREE.AmbientLight(), new THREE.DirectionalLight()])
  const builder = backend.createNodeBuilder(object, renderer)
  Object.assign(builder, { scene, material, camera, lightsNode: lights, environmentNode: null, fogNode: scene.fogNode ?? null, clippingContext: null })
  // What a skeleton asks of the GPU, with the least that WebGL2 promises.
  Object.assign(builder, { getUniformBufferLimit: () => 16_384 })
  builder.context.material = material
  builder.build()
  return builder
}

/** A shader that was built: the name or the type of its material, and its two stages. */
export interface BuiltShader {
  readonly name: string
  readonly vertex: string
  readonly fragment: string
}

/**
 * Every shader that `draw` draws with, in order. Only the backend is missing:
 * where three would hand it an object, this builds the shader and lets its
 * nodes draw what they need first.
 */
export function shadersOf(renderer: THREE.WebGPURenderer, draw: () => void): BuiltShader[] {
  const shaders: BuiltShader[] = []
  const drawBuilt = (...[object, material, scene, camera]: [THREE.Object3D, THREE.Material, THREE.Scene, THREE.Camera]): void => {
    const { vertexShader, fragmentShader, updateBeforeNodes } = builtFor(renderer, { object, material, scene, camera })
    shaders.push({ name: material.name || material.type, vertex: vertexShader, fragment: fragmentShader })
    for (const node of updateBeforeNodes) node.updateBefore({ renderer })
  }
  Object.assign(renderer, { _handleObjectFunction: drawBuilt })
  vi.spyOn(renderer, 'render').mockImplementation((drawn, camera) => {
    // three draws a lone mesh, as the quads of its own nodes are, in an empty scene.
    const scene = drawn instanceof THREE.Scene ? drawn : new THREE.Scene()
    const drawObject = (renderer.getRenderObjectFunction() ?? renderer.renderObject.bind(renderer)) as (...draw: unknown[]) => void
    drawn.traverse((object) => {
      const { isMesh, geometry, material } = object as THREE.Mesh
      if (isMesh) drawObject(object, scene, camera, geometry, material, null, null, null)
    })
  })
  draw()
  return shaders
}
