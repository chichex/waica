// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import { FrameDepthOfField, normalizedFocus } from './frame-depth-of-field.js'
import { buildingRenderer, shadersOf } from './test-shaders.js'
import { defined } from './test-support.js'

afterEach(() => vi.restoreAllMocks())

it.each([
  { forceWebGL: true, sample: 'textureLod(' },
  { forceWebGL: false, sample: 'textureSampleLevel(' },
])('builds a depth gather with explicit LOD inside a per-pixel branch ($sample)', ({ forceWebGL, sample }) => {
  const renderer = buildingRenderer(forceWebGL)
  const depth = new THREE.DepthTexture(32, 32)
  const input = new THREE.RenderTarget(32, 32, { depthTexture: depth })
  const filter = new FrameDepthOfField(input, depth)
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const shader = defined(shadersOf(renderer, () => filter.draw(renderer))[0])
  const sharp = shader.fragment.indexOf('0.25')
  expect(sharp).toBeGreaterThan(0)
  expect(shader.fragment.indexOf(sample)).toBeGreaterThan(sharp)
  expect(shader.fragment.split(sample)).toHaveLength(13)
  expect(logged).not.toHaveBeenCalled()
  filter.dispose()
  input.dispose()
})

it.each([Number.MAX_VALUE, Infinity, Number.MIN_VALUE, -Infinity, NaN])('bounds extreme world focus %s in the depth coordinate', (distance) => {
  const { nearRatio, focus } = normalizedFocus({ near: 0.1, far: 1000, distance })
  expect(nearRatio).toBeCloseTo(0.0001, 10)
  expect(focus).toBe(distance >= 1000 ? 1 : nearRatio)
  expect(Math.fround(focus)).toBeGreaterThan(0)
})
