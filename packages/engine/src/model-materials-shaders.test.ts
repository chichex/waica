// @vitest-environment happy-dom
// The shaders three builds for what the wind moves and for a material that a game gave (issue #490, ADR 0083), in every
// pass that draws a Model, on both Render Backends.
import { color, float, fog, mix, mx_noise_float, positionLocal, positionWorld, smoothstep, vec3 } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FrameOcclusion } from './frame-occlusion.js'
import { ModelMaterials } from './model-materials.js'
import { LiveWind } from './model-wind.js'
import { buildingRenderer, shadersOf, type BuiltShader } from './test-shaders.js'
import { defined } from './test-support.js'

afterEach(() => {
  vi.restoreAllMocks()
})

const MESHES = {
  'one mesh': (material: THREE.Material): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(), material),
  'the copies of one': (material: THREE.Material): THREE.Mesh => new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 3),
}

type Pass = (renderer: THREE.WebGPURenderer, scene: THREE.Scene) => void

const camera = new THREE.PerspectiveCamera()

/** What draws a scene in a frame, as its renderer is asked to. */
const PASSES: Record<string, Pass> = {
  'the picture': (renderer, scene) => renderer.render(scene, camera),
  'a shadow map': (renderer, scene) => {
    scene.overrideMaterial = new THREE.ShadowNode(new THREE.DirectionalLight(), new THREE.DirectionalLight().shadow).getShadowMaterial()
    renderer.render(scene, camera)
  },
  'the ambient occlusion': (renderer, scene) => new FrameOcclusion(renderer).compute({ scene, camera, width: 64, height: 36 }, { intensity: 1, radius: 0.5 }),
}

/** The first shader that a pass draws `mesh` with, once a Model with that wind and that material of the game's dressed it. */
function shaderOf({ mesh, pass, wind = 0, given = null, fogNode = null }: { mesh: THREE.Mesh; pass: Pass; wind?: number; given?: THREE.Material | null; fogNode?: THREE.Node | null }, renderer: THREE.WebGPURenderer): BuiltShader {
  const materials = new ModelMaterials(new LiveWind(() => 0))
  materials.wind.wind = wind
  if (given) materials.give(given, null)
  const scene = Object.assign(new THREE.Scene(), { fogNode })
  scene.add(mesh)
  materials.dress({ root: scene, shape: null, bounds: () => new THREE.Box3().setFromObject(mesh) })
  return defined(shadersOf(renderer, () => pass(renderer, scene))[0], 'a shader')
}

/** The wet ground of the README. */
function wetGround(): THREE.MeshStandardNodeMaterial {
  const wet = new THREE.MeshStandardNodeMaterial()
  const puddle = smoothstep(0, 0.4, mx_noise_float(positionWorld.xz.mul(0.35)))
  wet.colorNode = mix(color(0x4a4238), color(0x1b1a18), puddle)
  wet.roughnessNode = mix(0.7, 0.05, puddle)
  return wet
}

/** Each time a vertex shader puts a vertex somewhere, in order. */
const placings = ({ vertex }: BuiltShader): string[] => vertex.split('\n').filter((line) => line.includes('positionLocal = '))

const CASES = Object.entries(MESHES).flatMap(([drawn, meshOf]) => Object.entries(PASSES).map(([where, pass]) => ({ drawn, where, meshOf, pass })))

describe.each([{ backend: 'webgpu', forceWebGL: false }, { backend: 'webgl2', forceWebGL: true }])('$backend', ({ forceWebGL }) => {
  it.each(CASES)('the wind moves $drawn in $where, from where it stands', ({ drawn, meshOf, pass }) => {
    const renderer = buildingRenderer(forceWebGL)
    const file = new THREE.MeshStandardMaterial()
    const still = placings(shaderOf({ mesh: meshOf(file), pass }, renderer))
    const moved = placings(shaderOf({ mesh: meshOf(file), pass, wind: 0.5 }, renderer))

    // Its geometry's place and, for a copy, its own.
    expect(still).toHaveLength(drawn === 'one mesh' ? 1 : 2)
    expect(still.join()).not.toContain('sin(')
    // The sway comes last and is worked out from that place, so two copies are not at the same point of it.
    expect(moved.slice(0, -1)).toEqual(still)
    expect(moved.at(-1)).toMatch(/positionLocal \+ .*sin\(.*positionLocal, 1\.0/)
  })

  it.each(CASES)('a material of the game’s keeps its own shape on $drawn in $where', ({ meshOf, pass }) => {
    const given = new THREE.MeshStandardNodeMaterial()
    given.positionNode = positionLocal.add(vec3(0, 0.125, 0))
    const last = placings(shaderOf({ mesh: meshOf(new THREE.MeshStandardMaterial()), pass, wind: 0.5, given }, buildingRenderer(forceWebGL))).at(-1)
    expect(last).toContain('0.125')
    expect(last).not.toContain('sin(')
  })

  it.each(Object.entries(MESHES))('a wet ground, a material of the game’s, takes the fog of the scene: %s', (_, meshOf) => {
    const given = wetGround()
    const [clear, foggy] = [null, fog(color(0x8899aa), float(0.375))].map((fogNode) =>
      shaderOf({ mesh: meshOf(new THREE.MeshStandardMaterial()), pass: defined(PASSES['the picture']), given, fogNode }, buildingRenderer(forceWebGL)).fragment)
    // The width of its puddles, and nothing of the fog.
    expect(clear).toContain('0.35')
    expect(clear).not.toContain('0.375')
    expect(foggy).toContain('0.375')
  })
})
