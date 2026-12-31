// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Model } from './components/model.js'
import { writeModelCopies } from './model-copies.js'
import type { RuntimeSnapshot } from './runtime-inspection.js'
import { loadScene } from './scene.js'
import { ready3dGame, registryOf, runtimeBridgeOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { beforeRender, copyMeshes } from './test-model-copies.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

it('RuntimeSnapshot: a Model says which version its distance makes it draw, and with copies how many draw each (issue #487)', async () => {
  const { game } = await ready3dGame()
  const lighter = [{ src: '/mid.glb', from: 20 }, { src: '/far.glb', from: 40 }]
  // The camera of the scene is at (0, 0, 10).
  const at = (name: string, z: number, props: Record<string, unknown>) => ({ name, position: [0, 0, z] as [number, number, number], components: [{ type: 'Model', props }] })
  const copies = writeModelCopies([0, -5, -15, -35, -100, -100].map((z) => ({ position: [0, 0, z] })))
  loadScene(game, scene3d([
    at('Near', 0, { src: '/full.glb', lighter }), at('Far', -20, { src: '/full.glb', lighter }), at('Gone', -20, { src: '/full.glb', drawDistance: 25 }),
    at('Wood', 0, { src: '/full.glb', lighter, drawDistance: 60, copies }), at('Plain', -90, { src: '/full.glb' }),
  ]), registryOf({ Model }))
  await game.assets.ready()
  const bridge = runtimeBridgeOf(game)
  const snapshot = bridge.inspect()

  const versionOf = (name: string): unknown => (stateOf(snapshot, name) as Record<string, unknown>).drawnVersion
  expect(['Near', 'Far', 'Gone', 'Wood', 'Plain'].map(versionOf)).toEqual([0, 1, 'none', { versions: [2, 1, 1], none: 2 }, null])
  expect(stateOf(snapshot, 'Far')).toMatchObject({ lighter, drawDistance: 0 })
  game.dispose()
})

/** What `inspect_runtime` shows of an entity's Model. */
const stateOf = ({ entities }: RuntimeSnapshot, name: string): unknown => entities.find((entity) => entity.name === name)?.components[0]?.state

it('RuntimeSnapshot: a Model says how many copies it has and how many the camera drew, and a plain one that it has none (issue #482)', async () => {
  // In front of the camera of the scene, at (0, 0, 10), and behind it, by turns.
  const copies = writeModelCopies(Array.from({ length: 5000 }, (_, index) => ({ position: [index % 7, 0, index % 5 === 0 ? 0 : 30] })))
  const { game } = await ready3dGame()
  loadScene(game, scene3d([
    { name: 'Meadow', components: [{ type: 'Model', props: { shape: 'box', copies } }] },
    { name: 'Crate', components: [{ type: 'Model', props: { shape: 'box' } }] },
  ]), registryOf({ Model }))
  const bridge = runtimeBridgeOf(game)
  expect(stateOf(bridge.inspect(), 'Meadow')).toMatchObject({ copyCount: { total: 5000, drawn: 0 } })

  game.scene.updateMatrixWorld(true)
  game.camera.updateMatrixWorld()
  for (const mesh of copyMeshes(defined(defined(game.find('Meadow')).get(Model)).root).seen) beforeRender(mesh, game.camera)
  const snapshot = bridge.inspect()

  expect(stateOf(snapshot, 'Meadow')).toMatchObject({
    copyCount: { total: 5000, drawn: 1000 },
    // Cut by the limit of any long text, so the entity fits in the snapshot.
    copies: { $waica: 'truncated', reason: 'string', originalLength: copies.length },
  })
  expect(stateOf(snapshot, 'Crate')).toMatchObject({ copies: '', copyCount: null })
  game.dispose()
})
