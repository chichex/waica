// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { loadScene } from '../scene.js'
import { scene3d, use3dTestEnvironment } from '../test-game-3d.js'
import { crate, FLOOR, physicsFixture, worldOf } from '../test-physics-3d.js'
import { defined } from '../test-support.js'

use3dTestEnvironment()

it('keeps entity order and the fixed level through a physics rebuild, independent of submission order', async () => {
  const { game } = await physicsFixture([FLOOR, crate('A', 2), crate('B', 4), crate('C', 6)])
  const world = worldOf(game)
  const level = world.navigationLevel()
  vi.spyOn(world, 'shuffled', 'get').mockReturnValueOnce(true)
  const searched: string[] = []
  game.physics.routes.begin()
  for (const name of ['C', 'B', 'A']) {
    game.physics.routes.request(defined(game.find(name)), (revision) => ({
      since: 1,
      run: () => { expect(revision).toBe(level); searched.push(name); return undefined },
    }))
  }
  game.physics.step()
  const rebuilt = worldOf(game)
  game.physics.routes.resolve(rebuilt, game.entities)
  expect(rebuilt).not.toBe(world)
  expect(searched).toEqual(['A'])
})

it('drops outstanding intents on unload and never dispatches them in the next scene', async () => {
  const { game, registry, step } = await physicsFixture([FLOOR, crate('Mover', 4)])
  const run = vi.fn(() => undefined)
  game.physics.routes.begin()
  game.physics.routes.request(defined(game.find('Mover')), () => ({ since: 1, run }))
  loadScene(game, scene3d([FLOOR, crate('Mover', 4)]), registry)
  step(1)
  expect(run).not.toHaveBeenCalled()
})

it('plans at once for a mover that asks outside a Simulation Step, both searches of its chain', async () => {
  const { game } = await physicsFixture([FLOOR, crate('Mover', 4)])
  const level = worldOf(game).navigationLevel()
  const searched: string[] = []
  game.physics.routes.request(defined(game.find('Mover')), (revision) => ({
    since: 1,
    run: () => {
      expect(revision).toBe(level)
      searched.push('first')
      return { since: 1, run: () => { searched.push('second'); return undefined } }
    },
  }))
  expect(searched).toEqual(['first', 'second'])
  expect(game.physics.routes.level).toBe(level)
})
