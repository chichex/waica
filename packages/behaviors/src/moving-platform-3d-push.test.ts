// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { block, course, platform, position, walker, walkerBody } from './test-moving-platform-3d.js'

use3dTestEnvironment()

it('rejects a slow lift step when a low ceiling cuts a jump short', async () => {
  const fixture = await course([
    platform({ path: [[0, 1, 0]], speed: 0.6 }), walker([0, 0.82, 0]), block('Ceiling', [0, 1.535, 0], [4, 0.2, 4]),
  ])
  fixture.step(1)
  const y = position(fixture, 'Lift').y
  const body = walkerBody(fixture)
  expect(body.jump(20)).toBe(true)
  fixture.step(1)
  expect(position(fixture, 'Lift').y).toBeCloseTo(y, 4)
})

it('rejects a slow descending lift before squeezing a standing character into the floor', async () => {
  const fixture = await course([
    platform({ path: [[0, -1, 0]], speed: 0.6 }, [0, 1.425, 0]),
    walker([0, 0.62, 0]),
    block('Floor', [0, -0.5, 0], [4, 1, 4]),
  ])
  fixture.step(5)
  expect(position(fixture, 'Lift').y).toBeCloseTo(1.425, 4)
  expect(position(fixture, 'Walker').y).toBeGreaterThanOrEqual(0.6)
})

it('pushes a grounded character sideways even when the lower platform edge grazes the capsule cap', async () => {
  const fixture = await course([
    platform({ path: [[2, 0, 0]], speed: 12 }, [-1.42, 1.32, 0]),
    walker([0, 0.62, 0]),
    block('Floor', [0, -0.5, 0], [6, 1, 4]),
  ])
  fixture.step(3)
  expect(position(fixture, 'Lift').x).toBeCloseTo(-0.82, 4)
  expect(position(fixture, 'Walker').x).toBeGreaterThan(0.2)
  expect(position(fixture, 'Walker').y).toBeGreaterThanOrEqual(0.6)
})

