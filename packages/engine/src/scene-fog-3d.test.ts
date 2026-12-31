// @vitest-environment happy-dom
// The fog of a 3D scene as three gets it (issue #476): the values it mixes into each material, and the shaders three
// builds with it on both Render Backends. Building them needs no GPU; the end-to-end checks look at the pixels.
import { uniform } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ParticleBatch3D } from './particle-batch-3d.js'
import { canvasBackground } from './render-output.js'
import { SceneFog3d } from './scene-fog-3d.js'
import type { ExponentialFog, LinearFog } from './scene-render-options.js'
import { defined } from './test-support.js'

afterEach(() => {
  vi.restoreAllMocks()
})

const LINEAR: LinearFog = { kind: 'linear', color: '#204060', near: 5, far: 30 }
const EXPONENTIAL: ExponentialFog = { kind: 'exponential', color: '#204060', density: 0.5 }

/** What the scene's fog mixes into what is drawn with `material`: its color as the canvas shows it, and the numbers of its curve in order. */
function fogOver(scene: THREE.Scene, material: THREE.Material = new THREE.MeshStandardMaterial()): { color: string; numbers: number[] } {
  const frame = Object.assign(new THREE.NodeFrame(), { material })
  const color = new THREE.Color(0xffffff)
  const numbers: number[] = []
  defined(scene.fogNode, 'the fog').traverse((node) => {
    if (!(node instanceof THREE.UniformNode)) return
    const { updateType } = node
    if (updateType === THREE.NodeUpdateType.OBJECT) node.update(frame)
    const value: unknown = node.value
    if (value instanceof THREE.Color) color.multiply(value)
    else if (updateType === THREE.NodeUpdateType.OBJECT) color.multiplyScalar(Number(value))
    else numbers.push(Number(value))
  })
  return { color: `#${color.getHexString()}`, numbers }
}

it('puts nothing on a scene without a fog, and never touches the one a game put there itself', () => {
  const scene = new THREE.Scene()
  const own = new THREE.Fog(0xff0000, 1, 5)
  scene.fog = own
  const fog = new SceneFog3d(scene)
  fog.sync(null)
  expect(scene.fogNode).toBeUndefined()

  fog.sync(LINEAR)
  expect(scene.fogNode).toBeTruthy()
  expect(scene.fog).toBe(own)
  fog.sync(null)
  expect(scene.fogNode).toBeNull()
  expect(scene.fog).toBe(own)

  const ownNode = new THREE.Node()
  scene.fogNode = ownNode
  fog.sync(null)
  expect(scene.fogNode).toBe(ownNode)
})

it('follows its color and its numbers live on the same node, and has another for the other kind', () => {
  const scene = new THREE.Scene()
  const fog = new SceneFog3d(scene)
  fog.sync(LINEAR)
  const node = scene.fogNode
  expect(fogOver(scene)).toEqual({ color: '#204060', numbers: [5, 30] })
  fog.sync({ ...LINEAR, color: '#ff8800', near: 10, far: 40 })
  expect(fogOver(scene)).toEqual({ color: '#ff8800', numbers: [10, 40] })
  expect(scene.fogNode).toBe(node)

  fog.sync(EXPONENTIAL)
  expect(fogOver(scene)).toEqual({ color: '#204060', numbers: [0.5] })
  expect(scene.fogNode).not.toBe(node)
  fog.sync(LINEAR)
  expect(scene.fogNode).toBe(node)
})

it('has uniforms older than those of any scene, also in a Game whose first fog comes late (issue #488)', () => {
  const scene = new THREE.Scene()
  const fog = new SceneFog3d(scene)
  const ofAScene = uniform(0)
  const ids: number[] = []
  for (const declared of [LINEAR, EXPONENTIAL]) {
    fog.sync(declared)
    defined(scene.fogNode, 'the fog').traverse((node) => {
      if (node instanceof THREE.UniformNode) ids.push(node.id)
    })
  }
  expect(ids.length).toBeGreaterThan(0)
  expect(Math.max(...ids)).toBeLessThan(ofAScene.id)
})

it.each([{ near: 50, far: 50 }, { near: 50, far: 10 }, { near: 0, far: 0 }])('is full just past where it starts when it would be before: $near to $far', (range) => {
  const scene = new THREE.Scene()
  new SceneFog3d(scene).sync({ ...LINEAR, ...range })
  const [near, far] = fogOver(scene).numbers.map(Math.fround)
  expect(near).toBe(range.near)
  expect(far).toBeGreaterThan(range.near)
  expect(far).toBeLessThan(range.near + 0.1)
})

it("without a color has the background's as the canvas shows it, follows it, and keeps the last one over what is no color", () => {
  const scene = new THREE.Scene()
  const fog = new SceneFog3d(scene)
  const colorOver = (background: THREE.Scene['background']): string => {
    scene.background = background
    fog.sync({ ...LINEAR, color: null })
    return fogOver(scene).color
  }
  expect(colorOver(canvasBackground(0x1a1a2e))).toBe('#1a1a2e')
  expect(colorOver(canvasBackground(0xc08040))).toBe('#c08040')
  expect(colorOver(new THREE.Texture())).toBe('#c08040')
  expect(colorOver(null)).toBe('#c08040')
})

it('without a color has the last background color, and never white, when it starts over what is no color', () => {
  const scene = new THREE.Scene()
  scene.background = canvasBackground(0x1a1a2e)
  const fog = new SceneFog3d(scene)
  scene.background = new THREE.Texture()
  fog.sync({ ...LINEAR, color: null })
  expect(fogOver(scene).color).toBe('#1a1a2e')

  // A scene that never had a color is cleared black.
  const bare = new THREE.Scene()
  new SceneFog3d(bare).sync({ ...LINEAR, color: null })
  expect(fogOver(bare).color).toBe('#000000')
})

it.each([
  { how: 'right after it', between: [] },
  { how: 'once it was off', between: [null] },
])('without a color never takes the color of the fog before it over what is no color, $how', ({ between }) => {
  const scene = new THREE.Scene()
  scene.background = canvasBackground(0xc08040)
  const fog = new SceneFog3d(scene)
  fog.sync(null)
  scene.background = new THREE.Texture()
  for (const declared of [{ ...LINEAR, color: '#ff0000' }, ...between, { ...EXPONENTIAL, color: null }]) fog.sync(declared)
  expect(fogOver(scene).color).toBe('#c08040')
})

it('without a color has the background color under a sky, which leaves it there', () => {
  const scene = new THREE.Scene()
  scene.background = canvasBackground(0xc08040)
  scene.backgroundNode = new THREE.Node()
  new SceneFog3d(scene).sync({ ...LINEAR, color: null })
  expect(fogOver(scene).color).toBe('#c08040')
})

it('is black over added light, also once a blend changes live, so far particles add nothing', () => {
  const scene = new THREE.Scene()
  new SceneFog3d(scene).sync(LINEAR)
  const particles = new ParticleBatch3D({ capacity: 1, seed: 1, blend: 'additive', batches: undefined })
  expect(fogOver(scene, particles.material).color).toBe('#000000')
  particles.setBlend('normal')
  expect(fogOver(scene, particles.material).color).toBe('#204060')
  particles.setBlend('additive')
  expect(fogOver(scene, particles.material).color).toBe('#000000')
  particles.dispose()
})

/** The slice of three's NodeBuilder a build needs filled in, as its renderer does before each one. */
interface ShaderBuilder {
  readonly context: Record<string, unknown>
  readonly fragmentShader: string
  build(): void
}

interface BuildingRenderer {
  readonly backend: { createNodeBuilder(object: THREE.Object3D, renderer: unknown): ShaderBuilder }
  readonly lighting: { getNode(scene: THREE.Scene, camera: THREE.Camera): { setLights(lights: THREE.Light[]): unknown } }
}

/** The fragment shader of a box of `material` in `scene`, in a renderer that never starts. */
function fragmentOf(scene: THREE.Scene, material: THREE.Material, forceWebGL: boolean): string {
  const renderer = new THREE.WebGPURenderer({ canvas: document.createElement('canvas'), forceWebGL })
  Object.assign(renderer, { _bindings: undefined })
  vi.spyOn(renderer, 'hasFeature').mockReturnValue(false)
  vi.spyOn(renderer, 'hasCompatibility').mockReturnValue(true)
  const { backend, lighting } = renderer as unknown as BuildingRenderer
  const camera = new THREE.PerspectiveCamera()
  const lightsNode = lighting.getNode(scene, camera)
  lightsNode.setLights([new THREE.AmbientLight()])
  const builder = backend.createNodeBuilder(new THREE.Mesh(new THREE.BoxGeometry(), material), renderer)
  Object.assign(builder, { scene, material, camera, lightsNode, environmentNode: null, fogNode: scene.fogNode ?? null, clippingContext: null })
  builder.context.material = material
  builder.build()
  return builder.fragmentShader
}

describe.each([{ backend: 'webgpu', forceWebGL: false }, { backend: 'webgl2', forceWebGL: true }])('$backend', ({ forceWebGL }) => {
  it.each([{ fog: LINEAR, curve: 'smoothstep(' }, { fog: EXPONENTIAL, curve: 'exp(' }])('builds a $fog.kind fog into a material, unless the material has none', ({ fog, curve }) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const scene = new THREE.Scene()
    expect(fragmentOf(scene, new THREE.MeshBasicMaterial(), forceWebGL)).not.toContain(curve)
    new SceneFog3d(scene).sync(fog)
    expect(fragmentOf(scene, new THREE.MeshBasicMaterial(), forceWebGL)).toContain(curve)
    expect(fragmentOf(scene, new THREE.MeshBasicMaterial({ fog: false }), forceWebGL)).not.toContain(curve)
    expect(logged).not.toHaveBeenCalled()
  })
})
