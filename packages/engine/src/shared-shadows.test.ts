// @vitest-environment happy-dom
// The shaders three builds for a material under lights that share their shadow maps (issue #458), on both Render
// Backends. Building them needs no GPU; the end-to-end checks compile them in a browser and look at the pixels.
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ResolvedLightShadow } from './scene-shadows.js'
import { SharedShadows, type SharingLight } from './shared-shadows.js'

/** The slice of three's NodeBuilder a build needs filled in, as its renderer does before each one. */
interface ShaderBuilder {
  readonly context: Record<string, unknown>
  readonly fragmentShader: string
  build(): void
}

interface LightsNode {
  setLights(lights: THREE.Light[]): unknown
  /** What three tells the shaders of one set of lights from another's by. */
  getCacheKey(force: boolean): number
}

interface BuildingRenderer {
  readonly backend: { createNodeBuilder(object: THREE.Object3D, renderer: unknown): ShaderBuilder }
  readonly lighting: { getNode(scene: THREE.Scene, camera: THREE.Camera): LightsNode }
}

const SETTINGS: ResolvedLightShadow = { enabled: true, mapSize: 512, maxDistance: 8, bias: -0.001, normalBias: 0.03, radius: 2 }

afterEach(() => {
  vi.restoreAllMocks()
})

/** One wall under `lights`, in a renderer that never starts, with the shadows the engine turns on. */
function wallUnder(lights: SharingLight[], forceWebGL: boolean): { shader(): string; key(): number } {
  const renderer = new THREE.WebGPURenderer({ canvas: document.createElement('canvas'), forceWebGL })
  Object.assign(renderer, { _bindings: undefined })
  Object.assign(renderer.shadowMap, { enabled: true, type: THREE.PCFShadowMap })
  vi.spyOn(renderer, 'hasFeature').mockReturnValue(false)
  vi.spyOn(renderer, 'hasCompatibility').mockReturnValue(true)
  const { backend, lighting } = renderer as unknown as BuildingRenderer
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const material = new THREE.MeshStandardMaterial()
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), material)
  wall.receiveShadow = true
  const lightsNode = lighting.getNode(scene, camera)
  lightsNode.setLights(lights)
  return {
    shader() {
      const builder = backend.createNodeBuilder(wall, renderer)
      Object.assign(builder, { scene, material, camera, lightsNode, environmentNode: null, fogNode: null, clippingContext: null })
      builder.context.material = material
      builder.build()
      return builder.fragmentShader
    },
    key: () => lightsNode.getCacheKey(true),
  }
}

const KINDS = [
  // three's soft filter reads a cube five times in a loop, and a plane five times in a row.
  { kind: 'point', readsPerMap: 1, light: () => new THREE.PointLight(0xffffff, 1, 10) },
  { kind: 'spot', readsPerMap: 5, light: () => new THREE.SpotLight(0xffffff, 1, 10) },
]
const BACKENDS = [{ backend: 'webgpu', forceWebGL: false }, { backend: 'webgl2', forceWebGL: true }]
const CASES = KINDS.flatMap((kind) => BACKENDS.map((backend) => ({ ...kind, ...backend })))

/** `count` lights of a kind in the scene, all of them casting. */
function lightsOf(count: number, create: () => SharingLight): SharingLight[] {
  return Array.from({ length: count }, (_, index) => {
    const light = create()
    light.position.set(index, 2, 0)
    light.castShadow = true
    return light
  })
}

/** The shadow maps a fragment shader declares, by name. */
function mapsOf(shader: string): string[] {
  const declared = shader.matchAll(/uniform sampler(?:2D|Cube)Shadow (\w+);|var (\w+) : texture_depth_\w+;/g)
  return [...declared].map(([, webgl, webgpu]) => webgl ?? webgpu ?? '')
}

/** Each line that reads a shadow map, with the conditions it is under. */
function readsOf(shader: string): { line: string; conditions: string[] }[] {
  const maps = mapsOf(shader)
  const blocks: string[] = []
  const reads: { line: string; conditions: string[] }[] = []
  for (const line of shader.split('\n').map((text) => text.trim())) {
    if (line.startsWith('}')) blocks.pop()
    const times = maps.reduce((sum, map) => sum + line.split(new RegExp(`(?:texture|textureSampleCompare\\w*)\\( ${map},`)).length - 1, 0)
    for (let read = 0; read < times; read += 1) reads.push({ line, conditions: [...blocks] })
    if (line.endsWith('{')) blocks.push(line)
  }
  return reads
}

describe.each(CASES)('$kind lights on $backend', ({ readsPerMap, light, forceWebGL }) => {
  it('reads each map once per pixel, for two lights as for twelve', () => {
    for (const count of [2, 12]) {
      const lights = lightsOf(count, light)
      const shared = new SharedShadows(2)
      for (const each of lights) shared.attach(each)
      const shader = wallUnder(lights, forceWebGL).shader()

      expect(mapsOf(shader)).toHaveLength(2)
      expect(readsOf(shader)).toHaveLength(2 * readsPerMap)
    }
  })

  it('reads a map only inside the condition that closes it', () => {
    const lights = lightsOf(3, light)
    const shared = new SharedShadows(2)
    for (const each of lights) shared.attach(each)
    const reads = readsOf(wallUnder(lights, forceWebGL).shader())

    const gates = reads.map(({ conditions }) => conditions.find((condition) => /nodeUniform\d+ > 0\.0/.test(condition)))
    expect(gates).not.toContain(undefined)
    expect(new Set(gates).size).toBe(2)
  })
})

describe.each(CASES)('$kind lights on $backend, as the owners change', ({ light, forceWebGL }) => {
  it('keeps the shader and its key when a turn passes from a light to another', () => {
    const lights = lightsOf(3, light)
    const [first, second, third] = lights
    if (!first || !second || !third) throw new Error('three lights expected')
    const shared = new SharedShadows(2)
    for (const each of lights) shared.attach(each)
    const wall = wallUnder(lights, forceWebGL)
    shared.fit([{ light: first, settings: SETTINGS, weight: 1 }, { light: second, settings: SETTINGS, weight: 1 }])
    const before = { shader: wall.shader(), key: wall.key() }

    shared.fit([{ light: third, settings: { ...SETTINGS, mapSize: 1024 }, weight: 0.5 }])
    expect({ shader: wall.shader(), key: wall.key() }).toEqual(before)
  })

  it('gives the shaders another key each time the lights change maps, so none that three kept is used again', () => {
    const lights = lightsOf(3, light)
    const wall = wallUnder(lights, forceWebGL)
    const keys = new Set<number>()
    const maps: number[] = []
    const look = (): void => {
      keys.add(wall.key())
      maps.push(mapsOf(wall.shader()).length)
    }
    look()
    let shared: SharedShadows | null = null
    for (const limit of [2, 1, 0, null]) {
      for (const each of lights) {
        shared?.detach(each)
        each.dispose()
      }
      shared = limit === null ? null : new SharedShadows(limit)
      for (const each of lights) shared?.attach(each)
      look()
    }
    expect(maps).toEqual([3, 2, 1, 0, 3])
    expect(keys.size).toBe(5)
  })
})
