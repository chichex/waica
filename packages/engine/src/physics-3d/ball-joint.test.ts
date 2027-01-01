// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { MemorySaveBackend } from '../saves/save-backend.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { worldOf } from '../test-physics-3d.js'
import { beforeChainStep, chainSaveFixture, tipFile } from './test-ball-saves.js'
import { ballOf, gapOf, live } from './test-hinges.js'

use3dTestEnvironment()

async function saveSwing(backend: MemorySaveBackend): Promise<void> {
  const fixture = await chainSaveFixture(backend, false)
  fixture.game.loadSceneByName('chain')
  await fixture.game.assets.ready()
  fixture.step(1)
  live(fixture, 'Tip').body.applyImpulse({ x: -2, y: 0, z: 1 }, true)
  fixture.step(15)
  expect(await fixture.game.saves.save()).toBe(true)
}

it.each([false, true])('seats a late tip on a support that has already swung (with Save: %s)', async (fromSave) => {
  const backend = new MemorySaveBackend()
  if (fromSave) await saveSwing(backend)
  const fixture = await chainSaveFixture(backend, 'tip')
  const { game, models, step } = fixture
  if (fromSave) expect(await game.saves.load()).toBe(true)
  else game.loadSceneByName('chain')
  await vi.waitFor(() => expect(worldOf(game).raw.bodies.len()).toBe(3))
  step(1)
  const support = live(fixture, 'Middle').body
  const start = support.translation().x
  support.applyImpulse({ x: 3, y: 0, z: 0 }, true)
  step(20)
  expect(support.translation().x - start).toBeGreaterThan(0.2)

  models.release(tipFile)
  await game.assets.ready()
  const gap = () => gapOf(ballOf(fixture, live(fixture, 'Tip').body))
  const before = beforeChainStep(fixture, gap)
  step(1)
  expect(before()).toBeLessThan(1e-5)
  expect(gap()).toBeLessThan(0.03)
})
