// @vitest-environment happy-dom
// The shaders three builds for the sky of a 3D scene (issue #481), on both Render Backends. Building them needs no GPU;
// the end-to-end checks look at the pixels.
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssetLoader } from './assets/asset-loader.js'
import { FakeTextureBackend } from './assets/test-helpers.js'
import { SceneImages } from './scene-images.js'
import type { SceneSky } from './scene-render-options.js'
import { SceneSky3d } from './scene-sky-3d.js'

afterEach(() => {
  vi.restoreAllMocks()
})

const LOOK = { rotation: 30, intensity: 1 }
const EQUIRECTANGULAR: SceneSky = { ...LOOK, image: '/night.png', faces: null }
const CUBE_MAP: SceneSky = { ...LOOK, image: null, faces: ['/px.png', '/nx.png', '/py.png', '/ny.png', '/pz.png', '/nz.png'] }

/** The slice of three's NodeBuilder a build needs filled in, as its renderer does before each one. */
interface ShaderBuilder {
  readonly context: Record<string, unknown>
  readonly fragmentShader: string
  build(): void
}

interface BuildingRenderer {
  readonly backend: { createNodeBuilder(object: THREE.Object3D, renderer: unknown): ShaderBuilder }
  readonly lighting: { getNode(scene: THREE.Scene, camera: THREE.Camera): unknown }
}

/** A scene that shows `sky`, its images already there. */
async function sceneUnder(sky: SceneSky): Promise<THREE.Scene> {
  const scene = new THREE.Scene()
  const assets = new AssetLoader({ backend: new FakeTextureBackend() })
  const shown = new SceneSky3d(scene, new SceneImages(assets), (uri) => uri)
  shown.sync(sky)
  await assets.ready()
  shown.sync(sky)
  return scene
}

/** The fragment shader of the sphere three draws the background of `scene` with, in a renderer that never starts. */
function backgroundShader(scene: THREE.Scene, forceWebGL: boolean): string {
  const renderer = new THREE.WebGPURenderer({ canvas: document.createElement('canvas'), forceWebGL })
  Object.assign(renderer, { _bindings: undefined })
  vi.spyOn(renderer, 'hasFeature').mockReturnValue(false)
  vi.spyOn(renderer, 'hasCompatibility').mockReturnValue(true)
  const { backend, lighting } = renderer as unknown as BuildingRenderer
  const camera = new THREE.PerspectiveCamera()
  const material = Object.assign(new THREE.NodeMaterial(), { colorNode: scene.backgroundNode, side: THREE.BackSide, lights: false, fog: false })
  const builder = backend.createNodeBuilder(new THREE.Mesh(new THREE.SphereGeometry(), material), renderer)
  Object.assign(builder, { scene, material, camera, lightsNode: lighting.getNode(scene, camera), environmentNode: null, fogNode: null, clippingContext: null })
  builder.context.material = material
  builder.build()
  return builder.fragmentShader
}

describe.each([
  { backend: 'webgpu', forceWebGL: false, flat: 'texture_2d<', cube: 'texture_cube<' },
  { backend: 'webgl2', forceWebGL: true, flat: 'uniform sampler2D', cube: 'uniform samplerCube' },
])('$backend', ({ forceWebGL, flat, cube }) => {
  it('builds a sky that reads one equirectangular image, or a cube map', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const equirectangular = backgroundShader(await sceneUnder(EQUIRECTANGULAR), forceWebGL)
    expect(equirectangular).toContain(flat)
    expect(equirectangular).toContain('asin(')
    expect(equirectangular).not.toContain(cube)

    const cubeMap = backgroundShader(await sceneUnder(CUBE_MAP), forceWebGL)
    expect(cubeMap).toContain(cube)
    expect(cubeMap).not.toContain(flat)
    expect(logged).not.toHaveBeenCalled()
  })
})
