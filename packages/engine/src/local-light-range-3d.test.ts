// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installLocalLightRange } from './local-light-range-3d.js'

interface ShaderBuilder extends THREE.NodeBuilder {
  context: { material: THREE.Material }
  fragmentShader: string
  updateNodes: THREE.Node[]
  build(): void
}

function room(forceWebGL: boolean, material = new THREE.MeshStandardMaterial()) {
  const renderer = new THREE.WebGPURenderer({ canvas: document.createElement('canvas'), forceWebGL })
  Object.assign(renderer, { _bindings: undefined })
  vi.spyOn(renderer, 'hasFeature').mockReturnValue(false)
  vi.spyOn(renderer, 'hasCompatibility').mockReturnValue(true)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), material)
  wall.receiveShadow = true
  const lightsNode = renderer.lighting.getNode(scene)
  const backend = renderer.backend as unknown as { createNodeBuilder(object: THREE.Object3D, renderer: THREE.WebGPURenderer): ShaderBuilder }
  return {
    renderer, scene, camera, lightsNode,
    build(lights: THREE.Light[]) {
      lightsNode.setLights(lights)
      const builder = backend.createNodeBuilder(wall, renderer)
      Object.assign(builder, { scene, material, camera, lightsNode, environmentNode: null, fogNode: null, clippingContext: null })
      builder.context.material = material
      builder.build()
      return builder
    },
  }
}

const points = (count: number) => Array.from({ length: count }, () => new THREE.PointLight(0xffffff, 4, 8))
const gate = /if\s*\([^\n]*waicaLocalLightRange[^\n]*\)\s*\{/g
const branches = (source: string) => [...source.matchAll(gate)]

afterEach(() => vi.restoreAllMocks())

const backends = [{ backend: 'GLSL', forceWebGL: true }, { backend: 'WGSL', forceWebGL: false }]

describe.each(backends)('$backend local light range', ({ forceWebGL }) => {
  it('leaves nine lights byte-identical, and branches around the native direct contribution from ten', () => {
    const fixture = room(forceWebGL)
    const lights = points(9)
    const native = fixture.build(lights).fragmentShader
    installLocalLightRange(fixture.renderer.lighting, fixture.scene)
    expect(fixture.build(lights).fragmentShader).toBe(native)
    lights.push(new THREE.PointLight(0xffffff, 0))
    const optimized = fixture.build(lights).fragmentShader
    expect(branches(optimized)).toHaveLength(10)
    for (const match of optimized.matchAll(/if\s*\([^\n]*waicaLocalLightRange[^\n]*\)\s*\{([^}]+)\}/g)) {
      expect(match[1]).toMatch(/directDiffuse/)
      expect(match[1]).toMatch(/directSpecular/)
    }
    expect(optimized).toMatch(/cutoff\s*>\s*0\.0/)
    expect(optimized).toMatch(/distance\s*>=\s*cutoff/)
  })

  it('keeps the native route for shadowed and projected lights, without counting them at the cutoff', () => {
    const fixture = room(forceWebGL)
    installLocalLightRange(fixture.renderer.lighting, fixture.scene)
    const shadow = new THREE.PointLight()
    shadow.castShadow = true
    const projector = new THREE.SpotLight()
    projector.map = new THREE.Texture()
    expect(branches(fixture.build([...points(9), shadow, projector]).fragmentShader)).toHaveLength(0)
    expect(branches(fixture.build([...points(10), shadow, projector]).fragmentShader)).toHaveLength(10)
  })
})

describe.each(backends)('$backend local light reach', ({ forceWebGL }) => {
  it('keeps discarding out-of-range contributions in large lists', () => {
    const fixture = room(forceWebGL)
    installLocalLightRange(fixture.renderer.lighting, fixture.scene)
    expect(branches(fixture.build(points(41)).fragmentShader)).toHaveLength(41)
    const ambient = Array.from({ length: 31 }, () => new THREE.AmbientLight())
    expect(branches(fixture.build([...ambient, ...points(10)]).fragmentShader)).toHaveLength(10)
  })

  it('requires radial reach even when a hard-edged spot bypasses the cone test', () => {
    const fixture = room(forceWebGL)
    installLocalLightRange(fixture.renderer.lighting, fixture.scene)
    const spots = Array.from({ length: 10 }, () => new THREE.SpotLight(0xffffff, 4, 8, Math.PI / 6, 0))
    const conditions = branches(fixture.build(spots).fragmentShader)
    expect(conditions).toHaveLength(10)
    for (const condition of conditions) expect(condition[0]).toMatch(/waicaLocalLightRange.*&&\s*\(.*>.*\|\|.*<=/)
  })
})

describe.each(backends)('$backend direct lighting inputs', ({ forceWebGL }) => {
  it('samples normal maps outside the divergent branch', () => {
    const material = new THREE.MeshPhysicalMaterial({ normalMap: new THREE.Texture(), clearcoat: 1, clearcoatNormalMap: new THREE.Texture() })
    const fixture = room(forceWebGL, material)
    installLocalLightRange(fixture.renderer.lighting, fixture.scene)
    const source = fixture.build(points(10)).fragmentShader
    const first = branches(source)[0]?.index ?? 0
    expect(first).toBeGreaterThan(0)
    const uniforms = [...source.matchAll(/uniform sampler2D (\w+);|var (\w+) : texture_2d<f32>;/g)]
    const samples = uniforms.flatMap(([, glsl, wgsl]) => [...source.matchAll(new RegExp(`(?:texture|textureSample)\\(\\s*${glsl ?? wgsl},`, 'g'))])
    expect(samples.length).toBeGreaterThanOrEqual(2)
    expect(samples.filter((match) => match.index < first).length).toBeGreaterThanOrEqual(2)
    for (const match of source.matchAll(/if\s*\([^\n]*waicaLocalLightRange[^\n]*\)\s*\{([^}]+)\}/g)) {
      expect(match[1]).not.toMatch(/texture\w*\(|d[FP]d[xy]\(/i)
    }
  })
})

describe.each(backends)('$backend live local lights', ({ forceWebGL }) => {
  it('uses the same program and live uniforms when a spot moves or goes hard, unlimited or dark', () => {
    const fixture = room(forceWebGL)
    installLocalLightRange(fixture.renderer.lighting, fixture.scene)
    const spot = new THREE.SpotLight(0xffffff, 3, 8, Math.PI / 6, 0.001)
    const lights = [...points(9), spot]
    const baked = fixture.build(lights)
    const key = fixture.lightsNode.getCacheKey(true)
    expect(branches(baked.fragmentShader)).toHaveLength(10)
    expect(branches(baked.fragmentShader)[0]?.[0]).toMatch(/>.*<=/)
    const node = baked.updateNodes.find((candidate) => candidate instanceof THREE.SpotLightNode)
    expect(node).toBeInstanceOf(THREE.SpotLightNode)
    spot.position.set(4, 3, 2)
    spot.updateMatrixWorld()
    spot.distance = 0
    spot.penumbra = 0
    spot.intensity = 0
    const frame = Object.assign(new THREE.NodeFrame(), { renderId: 1, camera: fixture.camera, renderer: fixture.renderer, scene: fixture.scene, object: baked.object, material: baked.material })
    frame.update()
    for (const updated of baked.updateNodes) frame.updateNode(updated)
    expect(node?.cutoffDistanceNode).toHaveProperty('value', 0)
    expect(node?.penumbraCosNode).toHaveProperty('value', Math.cos(spot.angle))
    expect(node?.colorNode).toHaveProperty('value.r', 0)
    expect(baked.updateNodes.some((uniform) => uniform instanceof THREE.UniformNode && uniform.value instanceof THREE.Vector3 && uniform.value.equals(spot.position))).toBe(true)
    expect(fixture.build(lights).fragmentShader).toBe(baked.fragmentShader)
    expect(fixture.lightsNode.getCacheKey(true)).toBe(key)
    expect(branches(fixture.build(lights.slice(0, -1)).fragmentShader)).toHaveLength(0)
    expect(fixture.build(lights).fragmentShader).toBe(baked.fragmentShader)
  })
})
