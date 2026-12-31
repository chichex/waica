// @vitest-environment happy-dom
// The shaders three builds for a frame with an ambient occlusion (issue #451), on both Render Backends: building them
// needs no GPU, and what three cannot build throws here.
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
  build(): void
}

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
  return renderer
}

/** The fragment shader of a box of `material` under an Ambient Light and a Sun. */
function fragmentOf(renderer: THREE.WebGPURenderer, material: THREE.Material): string {
  const { backend, lighting } = renderer as unknown as BuildingRenderer
  const [scene, camera] = [new THREE.Scene(), new THREE.PerspectiveCamera()]
  const lights = lighting.getNode(scene, camera)
  lights.setLights([new THREE.AmbientLight(), new THREE.DirectionalLight()])
  const builder = backend.createNodeBuilder(new THREE.Mesh(new THREE.BoxGeometry(), material), renderer)
  Object.assign(builder, { scene, material, camera, lightsNode: lights, environmentNode: null, fogNode: null, clippingContext: null })
  builder.context.material = material
  builder.build()
  return builder.fragmentShader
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
