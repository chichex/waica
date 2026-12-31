// @vitest-environment happy-dom
// The shaders three builds for a frame with an ambient occlusion (issue #451), on both Render Backends: those of the
// passes that compute it and those of the materials that read it.
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FrameOcclusion } from './frame-occlusion'
import { buildingRenderer, builtFor, shadersOf, type BuiltShader } from './test-shaders'

afterEach(() => {
  vi.restoreAllMocks()
})

const boxOf = (material: THREE.Material): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(), material)

/** The fragment shader of a box of `material`. */
function fragmentOf(renderer: THREE.WebGPURenderer, material: THREE.Material): string {
  return builtFor(renderer, { object: boxOf(material), material, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() }).fragmentShader
}

/** Every shader `compute` draws `objects` with, in order. */
function computedShaders(renderer: THREE.WebGPURenderer, objects: THREE.Object3D[]): BuiltShader[] {
  const scene = new THREE.Scene()
  scene.add(...objects)
  return shadersOf(renderer, () => {
    new FrameOcclusion(renderer).compute({ scene, camera: new THREE.PerspectiveCamera(), width: 64, height: 36 }, { intensity: 1, radius: 0.5 })
  })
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
