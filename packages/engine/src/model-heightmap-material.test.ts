// @vitest-environment happy-dom
import { color, float, fog } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { weightMapTexture } from './assets/weight-map-texture.js'
import { type GroundMaterialFields } from './ground-material-fields.js'
import type { HeightmapFields } from './heightmap-fields.js'
import { blendGround, groundTextureUv, type HeightmapMaterial } from './model-heightmap-material.js'
import { createMatteHeightmapMaterial, MatteNodeMaterial } from './model-matte.js'
import { evaluateGroundAlbedo } from './test-ground-albedo.js'
import { groundSamplers } from './test-ground-material.js'
import { buildingRenderer, builtFor } from './test-shaders.js'
import { defined } from './test-support.js'

const base: HeightmapFields = { width: 20, length: 12, maxHeight: 4, heightmap: 'hill.png', color: 0x446688, texture: '', texturePeriod: 7 }
const layer = { color: 0x88aa66, texture: '', texturePeriod: 5 }

afterEach(() => vi.restoreAllMocks())

const COLORS = [0x00ff00, 0x0000ff, 0xffffff].map((color) => ({ ...layer, color }))
const UP = [0, 1, 0]

function paintColor(layers: number, sample: (texture: THREE.Texture, uv: readonly number[]) => readonly number[]) {
  const material = new THREE.MeshStandardNodeMaterial()
  const group: GroundMaterialFields = { source: 'map', weightMap: 'paint.png', layers: COLORS.slice(0, layers) }
  blendGround(material, { ...base, color: 0xff0000, groundMaterials: group }, { extra: [], painted: weightMapTexture() })
  return (z: number) => evaluateGroundAlbedo(defined(material.colorNode), { position: [0, 0, z], normal: UP, sample })
}

it.each([
  { channels: [0, 0.5, 0, 0], layers: 3, rgb: [0.5, 0, 0.5] },
  { channels: [1, 0.5, 0.5, 0], layers: 3, rgb: [0.25, 0.75, 0.5] },
  { channels: [0, 0, 1, 0], layers: 3, rgb: [1, 1, 1] },
  { channels: [0, 1, 1, 1], layers: 1, rgb: [1, 0, 0] },
  { channels: [0, 0, 0, 1], layers: 3, rgb: [1, 0, 0] },
])('blends $layers painted layers with weights $channels', ({ channels, layers, rgb }) => {
  expect(paintColor(layers, () => channels)(0)).toEqual(rgb)
})

it('maps the top texel row to -Z and the half-texel blend to the middle, independently of material repeats', () => {
  const colorAt = paintColor(1, (_map, uv) => [THREE.MathUtils.clamp(1.5 - 2 * defined(uv[1]), 0, 1), 0, 0, 1])
  expect(colorAt(-6)).toEqual([0, 1, 0])
  expect(colorAt(0)).toEqual([0.5, 0.5, 0])
  expect(colorAt(6)).toEqual([1, 0, 0])
  const point = { position: [4, 0, -4], normal: UP }
  expect(evaluateGroundAlbedo(groundTextureUv(base, 7), point)).toEqual([2, 10 / 7])
  expect(evaluateGroundAlbedo(groundTextureUv(base, 2), point)).toEqual([7, 5])
})

it('marks the ground it paints as one whose shadow can stand still, since its node moves nothing (ADR 0090)', () => {
  const material = new THREE.MeshStandardNodeMaterial()
  blendGround(material, { ...base, groundMaterials: { source: 'rules', layers: [{ ...layer, rule: { heightAbove: 2 } }] } }, { extra: [], painted: null })

  expect(material.userData.waicaStillShadow).toBe(true)
})

it('begins rule blends at their thresholds and gives the last full layer priority', () => {
  const material = new THREE.MeshStandardNodeMaterial()
  const groundMaterials: GroundMaterialFields = { source: 'rules', layers: [
    { ...defined(COLORS[0]), rule: { slopeAbove: 35 } }, { ...defined(COLORS[1]), rule: { heightAbove: 2 } },
  ] }
  blendGround(material, { ...base, color: 0xff0000, groundMaterials }, { extra: [], painted: null })
  const at = (height: number, slope: number) => {
    const angle = THREE.MathUtils.degToRad(slope)
    return evaluateGroundAlbedo(defined(material.colorNode), { position: [0, height, 0], normal: [Math.sin(angle), Math.cos(angle), 0] })
  }
  expect(at(2, 34)).toEqual([1, 0, 0])
  expect(at(1, 37.5)[1]).toBeCloseTo(0.5)
  expect(at(2.5, 45)).toEqual([0, 0.5, 0.5])
  expect(at(3, 45)).toEqual([0, 0, 1])
})

function shader(material: HeightmapMaterial, forceWebGL: boolean) {
  const scene = new THREE.Scene()
  scene.fogNode = fog(color(0x8899aa), float(0.375))
  const object = new THREE.Mesh(new THREE.PlaneGeometry(), material)
  const camera = new THREE.PerspectiveCamera()
  return builtFor(buildingRenderer(forceWebGL), { object, scene, material, camera }).fragmentShader
}

describe.each([true, false])('ground albedo shader (force WebGL: %s)', (forceWebGL) => {
  it('samples the active paint channels and keeps a separate UV for each repeated texture', () => {
    const map = weightMapTexture({ width: 2, height: 2, rgb: Float32Array.of(0, 0.5, 1, 0, 1, 0, 0, 0, 0, 1, 1, 1) })
    const extra = [new THREE.Texture(), new THREE.Texture()]
    const material = new THREE.MeshStandardNodeMaterial({ map: new THREE.Texture() })
    const fields = { ...base, groundMaterials: { source: 'map', weightMap: 'paint.png', layers: [layer, { ...layer, texturePeriod: 3 }] } } satisfies HeightmapFields
    blendGround(material, fields, { extra, painted: map })
    const samplers = groundSamplers(material)
    expect(samplers.get(map)).not.toContain(7)
    expect(samplers.get(defined(material.map))).toContain(7)
    expect(extra.map((entry) => samplers.get(entry)?.at(-1))).toEqual([5, 3])
    const code = shader(material, forceWebGL)
    expect(code).toContain('0.375') // The scene's fog still wraps the lit albedo.
    expect(code).toMatch(/max\(\s*1\.0,/)
    expect(code).toMatch(/max\(\s*0\.0,/)
    expect(code).toContain('0.5') // The map is centred on the fitted ground.
  })

  it('uses both smooth thresholds in order on the matte lighting path', () => {
    const materials: GroundMaterialFields = { source: 'rules', layers: [
      { ...layer, rule: { slopeAbove: 35 } }, { ...layer, color: 0xffffff, rule: { heightAbove: 2 } },
    ] }
    const material = createMatteHeightmapMaterial(base.color, null)
    blendGround(material, { ...base, groundMaterials: materials }, { extra: [], painted: null })
    expect(material).toBeInstanceOf(MatteNodeMaterial)
    expect((material as MatteNodeMaterial).setupEnvironment()).toBeNull()
    const code = shader(material, forceWebGL)
    expect(code).toMatch(/smoothstep\(\s*35\.0,\s*40\.0,/)
    expect(code).toMatch(/smoothstep\(\s*2\.0,\s*3\.0,/)
    expect(code.indexOf('35.0')).toBeLessThan(code.indexOf('2.0, 3.0'))
    expect(code).toContain('acos(')
    expect(code).toContain('0.375')
  })
})
