// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import { FrameDepthOfField, normalizedFocus } from './frame-depth-of-field.js'
import { buildingRenderer, shadersOf } from './test-shaders.js'

afterEach(() => vi.restoreAllMocks())

it.each([
  { forceWebGL: true, sample: 'textureLod(' },
  { forceWebGL: false, sample: 'textureLoad(' },
])('builds two depth-aware gathers with explicit LOD and normalized weights ($sample)', ({ forceWebGL, sample }) => {
  const renderer = buildingRenderer(forceWebGL)
  const depth = new THREE.DepthTexture(32, 32)
  const input = new THREE.RenderTarget(32, 32, { depthTexture: depth })
  const filter = new FrameDepthOfField(input, depth)
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const shaders = shadersOf(renderer, () => filter.draw(renderer))
  expect(shaders).toHaveLength(2)
  for (const { fragment } of shaders) {
    const loop = fragment.indexOf('for (')
    expect(loop).toBeGreaterThan(0)
    expect(fragment.slice(loop)).toContain('ceil(')
    expect(fragment.slice(loop)).toContain(sample)
    expect(fragment.slice(loop)).toContain('min(')
    expect(fragment.slice(loop)).toContain('fract(')
  }
  expect(logged).not.toHaveBeenCalled()
  filter.dispose()
  input.dispose()
})

it.each([
  [Number.MAX_VALUE, 0], [Infinity, 0], [Number.MIN_VALUE, 1.5], [-Infinity, 1.5], [NaN, 1],
])('bounds extreme world focus %s before converting to float', (distance, expected) => {
  const { nearRatio, nearOverFocus } = normalizedFocus({ near: 0.1, far: 1000, distance })
  expect(nearRatio).toBeCloseTo(0.0001, 10)
  expect(Math.fround(nearOverFocus)).toBe(expected)
})

it('preserves focus outside the camera’s clip range rather than focusing on a clip plane', () => {
  const lens = { near: 0.1, far: 100 }
  const behind = normalizedFocus({ ...lens, distance: 200 })
  // Clear depth is exactly the far plane, here half the declared focus distance and fully blurred.
  expect(behind.nearOverFocus / behind.nearRatio).toBe(0.5)
  // Depth zero is exactly the near plane, here 1.25 times the declared focus distance.
  expect(normalizedFocus({ ...lens, distance: 0.08 }).nearOverFocus).toBe(1.25)
})
