// @vitest-environment happy-dom
// The shader of a material of the game's that reads a reflection (issue #553), on both Render Backends.
import { vec2, viewportUV } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { createReflection3d, type Reflection3d } from './reflection-3d.js'
import { buildingRenderer, builtFor } from './test-shaders.js'

afterEach(() => {
  vi.restoreAllMocks()
})

const reflectionOf = (): Reflection3d => createReflection3d({ space: '3d' } as Game, { node: new THREE.Group() } as unknown as Entity)

/** The fragment shader of a flat surface whose color is `color`. */
function fragmentOf(forceWebGL: boolean, color: THREE.Node<'vec4'>): string {
  const material = new THREE.MeshBasicNodeMaterial()
  material.colorNode = color
  const object = new THREE.Mesh(new THREE.PlaneGeometry(), material)
  return builtFor(buildingRenderer(forceWebGL), { object, material, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera() }).fragmentShader
}

describe.each([{ backend: 'webgpu', forceWebGL: false }, { backend: 'webgl2', forceWebGL: true }])('$backend', ({ forceWebGL }) => {
  it.each<[string, (reflection: Reflection3d) => THREE.Node<'vec4'>]>([
    ['as it is', ({ node }) => node],
    ['with waves', ({ node }) => node.sample(viewportUV.flipX().add(vec2(0.01, 0)))],
  ])('reads the reflection %s by the place of the pixel in the viewport', (_name, read) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const fragment = fragmentOf(forceWebGL, read(reflectionOf()))

    expect(fragment).toMatch(/texture(Sample)?\w*\(/)
    expect(fragment).toMatch(/fragcoord/i)
    expect(logged).not.toHaveBeenCalled()
  })
})
