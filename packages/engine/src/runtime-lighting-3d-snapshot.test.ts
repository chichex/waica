// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { PointLight } from './components/point-light.js'
import { Sun } from './components/sun.js'
import { loadScene } from './scene.js'
import { ready3dGame, registryOf, runtimeBridgeOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'

use3dTestEnvironment()

const REGISTRY = registryOf({ Sun, PointLight })
const DEFAULT_SHADOWS = {
  enabled: true, casting: true, mapSize: 2048, maxDistance: 40, bias: -0.0005, normalBias: 0.02, radius: 1,
  requested: {
    castShadows: true, shadowMapSize: null, shadowMaxDistance: null, shadowBias: null, shadowNormalBias: null, shadowRadius: null,
  },
}

describe('Runtime Snapshot lighting in a 3D scene (CA-16)', () => {
  it('reports the ambient, each Sun and each Point Light with their entity, pose and look', async () => {
    const { game } = await ready3dGame()
    loadScene(
      game,
      scene3d(
        [
          { name: 'Daylight', components: [{ type: 'Sun', props: { direction: [0, -2, 0], color: 0xffeecc, intensity: 2.5 } }] },
          {
            name: 'Lamp',
            position: [3, 1, -2],
            components: [{ type: 'PointLight', props: { color: 0xff8800, intensity: 6, distance: 12, offsetY: 2 } }],
          },
        ],
        { lighting: { ambient: { color: '#223344', intensity: 0.3 } } },
      ),
      REGISTRY,
    )

    const { lighting } = runtimeBridgeOf(game).inspect({})

    expect(lighting.ambient).toEqual({ color: '#223344', intensity: 0.3 })
    expect(lighting.lights).toEqual([])
    expect(lighting.shadows).toEqual({ quality: 'medium', filter: 'soft', maxDistance: 40 })
    const sun = lighting.sun ?? []
    const lamps = lighting.pointLights ?? []
    expect(sun).toEqual([
      { entity: 'Daylight', id: 'entity-1', direction: [0, -1, 0], color: '#ffeecc', intensity: 2.5, shadows: DEFAULT_SHADOWS },
    ])
    expect(lamps).toEqual([
      {
        entity: 'Lamp', id: 'entity-2', position: [3, 3, -2], color: '#ff8800', intensity: 6, distance: 12,
        shadows: { ...DEFAULT_SHADOWS, mapSize: 512, maxDistance: 12 },
      },
    ])
    expect([...sun, ...lamps].every(({ id }) => id.startsWith('entity-'))).toBe(true)
  })

})

it('reports the effective shadow filter of each newly loaded scene', async () => {
  const { game } = await ready3dGame()
  const bridge = runtimeBridgeOf(game)
  loadScene(game, scene3d([], { shadows: { filter: 'fast' } }), REGISTRY)
  expect(bridge.inspect().lighting.shadows?.filter).toBe('fast')
  loadScene(game, scene3d([]), REGISTRY)
  expect(bridge.inspect().lighting.shadows?.filter).toBe('soft')
  const malformed: unknown = JSON.parse('{"space":"3d","shadows":{"filter":"unknown"}}')
  loadScene(game, { ...scene3d([]), render: malformed as NonNullable<ReturnType<typeof scene3d>['render']> }, REGISTRY)
  expect(bridge.inspect().lighting.shadows?.filter).toBe('soft')
})

it('Runtime Snapshot lighting: reports the Environment Light, its intensity now, and null without one (issue #447)', async () => {
  const { game } = await ready3dGame()
  loadScene(game, scene3d([], { lighting: { environment: { image: 'waica:sky.png', intensity: 0.5 } } }), REGISTRY)
  const bridge = runtimeBridgeOf(game)
  expect(bridge.inspect({}).lighting.environment).toEqual({ image: '/assets/sky.png', intensity: 0.5 })
  game.lighting.environment = { intensity: 2 }
  expect(bridge.inspect({}).lighting.environment).toEqual({ image: '/assets/sky.png', intensity: 2 })
  loadScene(game, scene3d([]), REGISTRY)
  expect(bridge.inspect({}).lighting.environment).toBeNull()
})

it('Runtime Snapshot lighting: reports the fog the scene declares, as it is now, and null without one (issue #476)', async () => {
  const { game } = await ready3dGame()
  loadScene(game, scene3d([], { lighting: { fog: { color: '#102030', far: 60 } } }), REGISTRY)
  const bridge = runtimeBridgeOf(game)
  expect(bridge.inspect({}).lighting.fog).toEqual({ kind: 'linear', color: '#102030', near: 20, far: 60 })
  game.lighting.fog = { kind: 'exponential', color: null, density: 0.1 }
  expect(bridge.inspect({}).lighting.fog).toEqual({ kind: 'exponential', color: null, density: 0.1 })
  loadScene(game, scene3d([]), REGISTRY)
  expect(bridge.inspect({}).lighting.fog).toBeNull()
})

it('Runtime Snapshot lighting: reports the sky the scene declares, as it is now, and null without one (issue #481)', async () => {
  const { game } = await ready3dGame()
  loadScene(game, scene3d([], { lighting: { sky: { image: 'waica:night.png', rotation: 90 } } }), REGISTRY)
  const bridge = runtimeBridgeOf(game)
  expect(bridge.inspect({}).lighting.sky).toEqual({ image: 'waica:night.png', faces: null, rotation: 90, intensity: 1 })
  const faces = ['px.png', 'nx.png', 'py.png', 'ny.png', 'pz.png', 'nz.png']
  game.lighting.sky = { faces, intensity: 2 }
  expect(bridge.inspect({}).lighting.sky).toEqual({ image: null, faces, rotation: 90, intensity: 2 })
  loadScene(game, scene3d([]), REGISTRY)
  expect(bridge.inspect({}).lighting.sky).toBeNull()
})

describe('Runtime Snapshot lighting, empty and 2D (CA-16)', () => {
  it('reports empty lists for a 3D scene with no 3D lights', async () => {
    const { game } = await ready3dGame()
    loadScene(game, scene3d([]), REGISTRY)
    const { lighting } = runtimeBridgeOf(game).inspect({})
    expect(lighting.sun).toEqual([])
    expect(lighting.pointLights).toEqual([])
    expect(lighting.shadows).toEqual({ quality: 'medium', filter: 'soft', maxDistance: 40 })
  })

  it('leaves a 2D snapshot as it was: only ambient and lights', async () => {
    const { game } = await ready3dGame()
    loadScene(game, { waicaScene: 3, entities: [{ name: 'Sun', components: [{ type: 'Sun' }] }] }, REGISTRY)
    const { lighting } = runtimeBridgeOf(game).inspect({})
    expect(Object.keys(lighting).sort()).toEqual(['ambient', 'lights'])
  })
})
