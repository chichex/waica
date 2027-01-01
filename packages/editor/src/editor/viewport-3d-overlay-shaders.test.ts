// @vitest-environment happy-dom
import { THREE } from '@waica/engine'
import { uniform } from 'three/tsl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildingRenderer, builtFor } from '../../../engine/src/test-shaders'
import { GridMaterial } from './viewport-3d-grid'
import { outlineMaterial } from './viewport-3d-outline'
import { screenTriangle } from './viewport-3d-screen'

afterEach(() => vi.restoreAllMocks())

describe.each([false, true])('editor shader build (forceWebGL=%s)', (forceWebGL) => {
  it('builds the grid with per-fragment depth, derivatives and the cell uniform', () => {
    const material = new GridMaterial()
    const object = screenTriangle(material)
    const scene = new THREE.Scene().add(object)
    const camera = new THREE.PerspectiveCamera()
    const { fragmentShader } = builtFor(buildingRenderer(forceWebGL), { object, material, scene, camera })
    expect(fragmentShader).toMatch(/frag_depth|gl_FragDepth/)
    expect(fragmentShader).toContain('fwidth(')
    expect(fragmentShader).toContain('editorGridCell')
    expect(fragmentShader).toMatch(/mix\([^,]*editorGridMinor,\s*[^,]*editorGridMajor,/)
    expect(fragmentShader).toContain('discard')
  })

  it('builds the outline by sampling the selection mask in logical pixels', () => {
    const mask = new THREE.RenderTarget(1, 1)
    const pixel = uniform(new THREE.Vector2()).setName('editorOutlineLogicalPixel')
    const material = outlineMaterial(mask.texture, pixel)
    const object = screenTriangle(material)
    const scene = new THREE.Scene().add(object)
    const camera = new THREE.OrthographicCamera()
    const { fragmentShader } = builtFor(buildingRenderer(forceWebGL), { object, material, scene, camera })
    expect(fragmentShader).toContain('editorOutlineLogicalPixel')
    expect(fragmentShader).toMatch(/textureSample|texture\(/)
  })
})
