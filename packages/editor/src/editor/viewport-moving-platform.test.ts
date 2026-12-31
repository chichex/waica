// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { MovingPlatform } from '@waica/behaviors'
import { loadScene, THREE, type Game, type SceneRegistry } from '@waica/engine'
import { ready3dGame, scene3d, use3dTestEnvironment as install3dTestEnvironment } from '../../../engine/src/test-game-3d'
import { DEFAULT_EDITOR_SETTINGS } from '../project/editor-settings'
import { createOverlays3d } from './viewport-3d-overlays'
import type { ViewportLive } from './viewport-live'

install3dTestEnvironment()

const pathOf = (game: Game) => game.scene.getObjectByName('waica:editor-platform-path')

function vertices(game: Game): number[] {
  const path = pathOf(game)
  if (!(path instanceof THREE.LineSegments) || !(path.geometry instanceof THREE.BufferGeometry)) throw new Error('expected path lines')
  const attribute: unknown = path.geometry.getAttribute('position')
  if (!(attribute instanceof THREE.BufferAttribute)) throw new Error('expected path vertices')
  return Array.from(attribute.array)
}

it('draws just the selected platform’s effective XYZ legs and closes only a loop', async () => {
  const { game } = await ready3dGame()
  const scene = scene3d([
    { name: 'Lift', prefab: 'tiles/lift', position: [4, 5, 6], overrides: { MovingPlatform: { path: [[0, 2, 0], [0, 2, 3]] } } },
    { name: 'Default lift', prefab: 'tiles/lift' },
    { name: 'Empty' },
  ])
  const registry: SceneRegistry = {
    components: { MovingPlatform },
    prefabs: { 'tiles/lift': { waicaPrefab: 1, type: 'tile', components: [{ type: 'MovingPlatform' }] } },
  }
  loadScene(game, scene, registry)
  await game.assets.ready()
  const overlays = createOverlays3d(game)
  const live: ViewportLive = { scene, registry, selected: 'Lift', grid: DEFAULT_EDITOR_SETTINGS.grid, mode: 'edit', componentVisibility: { appearance: true, collision: true } }
  try {
    overlays.update(live, true)
    const open = [0, 0, 0, 0, 2, 0, 0, 2, 0, 0, 2, 3]
    expect(vertices(game)).toEqual(open)
    expect(pathOf(game)?.position.toArray()).toEqual([4, 5, 6])
    overlays.update({ ...live, selected: 'Default lift' }, true)
    expect(vertices(game)).toEqual([0, 0, 0, 4, 0, 0])
    const platform = game.find('Lift')?.get(MovingPlatform)
    if (!platform) throw new Error('expected a platform')
    platform.loop = true
    overlays.update(live, true)
    expect(vertices(game)).toEqual([...open, 0, 2, 3, 0, 0, 0])
    for (const state of [{ selected: null }, { selected: 'Empty' }, { mode: 'play' as const }, { helpers3d: false }]) {
      overlays.update({ ...live, ...state }, true)
      expect(pathOf(game)).toBeUndefined()
    }
  } finally {
    overlays.dispose()
    game.dispose()
  }
})
