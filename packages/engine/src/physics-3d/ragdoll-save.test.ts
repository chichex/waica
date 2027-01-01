// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { MemorySaveBackend } from '../saves/save-backend.js'
import { scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { assemblyOf, expectCounts, heroOf, KNIGHT, knightFixture } from './test-ragdolls.js'

use3dTestEnvironment()
afterEach(() => vi.unstubAllGlobals())

it.each([true, false])('loads without ragdoll bodies (named scene: %s)', async (named) => {
  const backend = new MemorySaveBackend()
  const entries = [FLOOR, KNIGHT]
  const { game, registry, step } = await knightFixture(entries, { game: { saves: { backend } } })
  if (named) {
    game.registerSceneCatalog({ scenes: { room: scene3d(entries) }, registry })
    expect(game.loadSceneByName('room')).toBe(true)
    await game.assets.ready()
  }
  const { hero, animator, ragdoll } = heroOf(game)
  await vi.waitFor(() => expect(animator.current).toBe('Idle'))
  expect(ragdoll.goLimp()).toBe(true)
  for (const { record } of assemblyOf(game).limbs) record.body.setLinvel({ x: 5, y: 0, z: 0 }, true)
  step(120)
  expect(hero.position.x).toBeGreaterThan(1)
  expectCounts(game, 12, 10)
  expect(await game.saves.save()).toBe(true)
  const save = defined(await game.saves.read())
  expect(save.scene).toBe(named ? 'room' : null)
  expect(save.entities).toEqual([])
  expect(await game.saves.load()).toBe(true)
  await game.assets.ready()
  const restored = heroOf(game)
  expect(restored.ragdoll.limp).toBe(false)
  await vi.waitFor(() => expect(restored.animator.current).toBe('Idle'))
  expectCounts(game, 2, 0)
  if (named) {
    expect(restored.hero).not.toBe(hero)
    expect(restored.hero.position.toArray()).toEqual(KNIGHT.position)
  } else expect(restored.hero).toBe(hero)
})
