// @vitest-environment happy-dom
// The shaders three builds for a frame with an ambient occlusion (issue #451), on both Render Backends: those of the
// passes that compute it and those of the materials that read it. Building them needs no GPU, and what three cannot
// build throws here; compiling what it built takes a browser, and the end-to-end checks do it.
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FrameOcclusion } from './frame-occlusion'
import { drawStraightToCanvas, mapUvPerVertex } from './render-output'

/** The slice of three's NodeBuilder a build needs filled in, as its renderer does before each one. */
interface ShaderBuilder {
  scene: THREE.Scene
  material: THREE.Material
  camera: THREE.Camera
  lightsNode: unknown
  readonly context: Record<string, unknown>
  readonly fragmentShader: string
  /** The nodes that draw something of their own before what this shader draws. */
  readonly updateBeforeNodes: readonly { updateBefore(frame: { renderer: THREE.WebGPURenderer }): unknown }[]
  build(): void
}

/** What a shader is built for. */
type Drawn = Pick<ShaderBuilder, 'scene' | 'material' | 'camera'> & { readonly object: THREE.Object3D }

interface BuildingRenderer {
  readonly backend: { createNodeBuilder(object: THREE.Object3D, renderer: unknown): ShaderBuilder }
  readonly lighting: { getNode(scene: THREE.Scene, camera: THREE.Camera): { setLights(lights: THREE.Light[]): unknown } }
}

afterEach(() => {
  vi.restoreAllMocks()
})

/** A renderer set up as the engine's, which never starts: it answers for the features three asks it about. */
function buildingRenderer(forceWebGL: boolean): THREE.WebGPURenderer {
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

/** The shader of `object` in `material`, under an Ambient Light and a Sun. */
function builtFor(renderer: THREE.WebGPURenderer, { object, scene, material, camera }: Drawn): ShaderBuilder {
  const { backend, lighting } = renderer as unknown as BuildingRenderer
  const lights = lighting.getNode(scene, camera)
  lights.setLights([new THREE.AmbientLight(), new THREE.DirectionalLight()])
  const builder = backend.createNodeBuilder(object, renderer)
  Object.assign(builder, { scene, material, camera, lightsNode: lights, environmentNode: null, fogNode: null, clippingContext: null })
  builder.context.material = material
  builder.build()
  return builder
}

const boxOf = (material: THREE.Material): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(), material)

/** The fragment shader of a box of `material`. */
function fragmentOf(renderer: THREE.WebGPURenderer, material: THREE.Material): string {
  return builtFor(renderer, { object: boxOf(material), material, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() }).fragmentShader
}

/**
 * Every shader `compute` draws `objects` with, in order, by the name or the type of its material. Only the backend is
 * missing: where three would hand it an object, this builds the shader and lets its nodes draw what they need first.
 */
function computedShaders(renderer: THREE.WebGPURenderer, objects: THREE.Object3D[]): { name: string; fragment: string }[] {
  const shaders: { name: string; fragment: string }[] = []
  const drawBuilt = (...[object, material, scene, camera]: [THREE.Object3D, THREE.Material, THREE.Scene, THREE.Camera]): void => {
    const { fragmentShader, updateBeforeNodes } = builtFor(renderer, { object, material, scene, camera })
    shaders.push({ name: material.name || material.type, fragment: fragmentShader })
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
  const scene = new THREE.Scene()
  scene.add(...objects)
  new FrameOcclusion(renderer).compute({ scene, camera: new THREE.PerspectiveCamera(), width: 64, height: 36 }, { intensity: 1, radius: 0.5 })
  return shaders
}

/** The same, as `shade` draws it. */
function shadedFragmentOf(renderer: THREE.WebGPURenderer, material: THREE.Material): string {
  let fragment = ''
  new FrameOcclusion(renderer).shade(() => {
    fragment = fragmentOf(renderer, material)
  })
  return fragment
}

/** How three names the factor of the ambient light in a shader, whatever the backend. */
const FACTOR = 'AmbientOcclusion ='

describe.each([{ backend: 'webgpu', forceWebGL: false }, { backend: 'webgl2', forceWebGL: true }])('$backend', ({ forceWebGL }) => {
  it('builds every pass that computes it: whole and cut out surfaces, the quad that keeps the result, the samples and both ways of the blur', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const wall = boxOf(new THREE.MeshStandardMaterial())
    const leaf = boxOf(new THREE.MeshStandardMaterial({ map: new THREE.Texture(), alphaTest: 0.5 }))
    const shaders = computedShaders(buildingRenderer(forceWebGL), [wall, leaf])
    expect(shaders.map(({ name }) => name)).toEqual(['NodeMaterial', 'NodeMaterial', 'MeshBasicNodeMaterial', 'SSAO.AO', 'SSAO.Blur', 'SSAO.Blur'])
    expect(shaders.slice(0, 2).map(({ fragment }) => fragment.includes('discard'))).toEqual([false, true])
    expect(logged).not.toHaveBeenCalled()
  })

  it('takes the occlusion into a lit opaque material, and only while the scene is shaded', () => {
    const renderer = buildingRenderer(forceWebGL)
    const material = new THREE.MeshStandardMaterial()
    expect(fragmentOf(renderer, material)).not.toContain(FACTOR)
    expect(shadedFragmentOf(renderer, material)).toContain(FACTOR)
    expect(fragmentOf(renderer, material)).not.toContain(FACTOR)
  })

  it('multiplies the light that comes from everywhere by it, and never the light of the Sun or of the material', () => {
    const shader = shadedFragmentOf(buildingRenderer(forceWebGL), new THREE.MeshStandardMaterial({ emissive: 0xff0000 }))
    const darkened = shader.split('\n').filter((line) => line.includes('ambientOcclusion') && !line.trim().startsWith('ambientOcclusion ='))
    expect(darkened.map((line) => line.trim().split(' ')[0]).filter((name) => /^(in)?direct|^Emissive|^total/.test(name ?? ''))).toEqual(['indirectDiffuse', 'indirectSpecular'])
  })

  it.each([
    { kind: 'a transparent material', material: () => new THREE.MeshStandardMaterial({ transparent: true }) },
    { kind: 'an unlit one', material: () => new THREE.MeshBasicMaterial() },
  ])('leaves $kind as it was', ({ material }) => {
    const renderer = buildingRenderer(forceWebGL)
    expect(shadedFragmentOf(renderer, material())).toBe(fragmentOf(renderer, material()))
  })
})
