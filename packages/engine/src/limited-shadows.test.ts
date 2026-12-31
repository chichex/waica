// @vitest-environment happy-dom
// Whose shadow maps the lights of a Game use as `render.shadows.maxLights` comes and goes (issue #458).
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { PointLight } from './components/point-light.js'
import { SpotLight } from './components/spot-light.js'
import { Sun } from './components/sun.js'
import type { Game } from './game.js'
import { loadScene, type SceneShadowsJson } from './scene.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

type ThreeLight = THREE.PointLight | THREE.SpotLight

const LIGHTS = registryOf({ Sun, PointLight, SpotLight })
const NAMES = ['Bulb 1', 'Bulb 2', 'Bulb 3', 'Beam 1', 'Beam 2']

/** Three PointLights and two SpotLights in a row, the first ones nearest to what the camera looks at. */
async function rowOfLights(shadows: SceneShadowsJson): Promise<Game> {
  const { game } = await ready3dGame()
  loadScene(game, scene3d(NAMES.map((name, index) => ({
    name, position: [index, 0, 0], components: [{ type: name.startsWith('Bulb') ? 'PointLight' : 'SpotLight', props: { distance: 9 } }],
  })), { shadows }), LIGHTS)
  renderFrame(game)
  return game
}

function lightOf(game: Game, name: string): ThreeLight {
  const entity = defined(game.find(name), name)
  return defined((entity.get(PointLight) ?? entity.get(SpotLight))?.light, `${name}'s three light`)
}

const allLights = (game: Game): ThreeLight[] => NAMES.map((name) => lightOf(game, name))

/** The shadow nodes the lights read, each once. */
function nodesOf(lights: ThreeLight[]): Set<THREE.ShadowNode> {
  const nodes = new Set<THREE.ShadowNode>()
  for (const { shadow } of lights) {
    shadow.shadowNode?.traverse((node) => {
      if (node instanceof THREE.ShadowNode) nodes.add(node)
    })
  }
  return nodes
}

/** Counts the shared maps that are freed from here on. */
function watchDisposal(nodes: Iterable<THREE.ShadowNode>): () => number {
  let disposed = 0
  for (const node of nodes) node.addEventListener('dispose', () => { disposed += 1 })
  return () => disposed
}

/** Every light has a map of its own, of its kind's size, as in a scene without the limit. */
function expectOwnMaps(lights: ThreeLight[]): void {
  const ranged = lights.map((light) => {
    const own = light instanceof THREE.SpotLight ? Object.hasOwn(light.shadow, 'updateMatrices') : light.shadow.shadowNode instanceof THREE.PointShadowNode
    return { casts: light.castShadow, own, size: light.shadow.mapSize.x, far: light.shadow.camera.far }
  })
  expect(ranged).toEqual(lights.map((light) => ({ casts: true, own: true, size: light instanceof THREE.SpotLight ? 1024 : 512, far: 9 })))
}

it('keeps every shadow, each on its own map, in a scene without the limit', async () => {
  const game = await rowOfLights({})
  expectOwnMaps(allLights(game))
  expect(game.shadows.maxLights).toBeNull()
  expect(game.shadows.policy).toEqual({ quality: 'medium', filter: 'soft', maxDistance: 40 })
  for (const name of NAMES) {
    const entity = defined(game.find(name))
    expect(game.shadows.isCasting(defined(entity.get(PointLight) ?? entity.get(SpotLight)))).toBe(true)
  }
})

it('sets, changes and clears the limit live, and tells three each time to build the shaders of every light again', async () => {
  const game = await rowOfLights({})
  const lights = allLights(game)
  const told = vi.fn()
  for (const light of lights) light.addEventListener('dispose', told)

  game.shadows.maxLights = 2
  renderFrame(game)
  expect(game.shadows.policy).toEqual({ quality: 'medium', filter: 'soft', maxDistance: 40, maxLights: 2 })
  expect(told).toHaveBeenCalledTimes(5)
  const two = nodesOf(lights)
  expect(two.size).toBe(4)
  const freedOfTwo = watchDisposal(two)

  game.shadows.maxLights = 1
  renderFrame(game)
  expect(told).toHaveBeenCalledTimes(10)
  expect(freedOfTwo()).toBe(4)
  const one = nodesOf(lights)
  expect(one.size).toBe(2)
  const freedOfOne = watchDisposal(one)

  game.shadows.maxLights = null
  renderFrame(game)
  expect(told).toHaveBeenCalledTimes(15)
  expect(freedOfOne()).toBe(2)
  expectOwnMaps(lights)
})

it('casts by a new limit at once, and shows its shadows whole, in a paused game too', async () => {
  const game = await rowOfLights({ maxLights: 2 })
  game.simulate = false
  const casting = (): string[] => NAMES.filter((name) => {
    const entity = defined(game.find(name))
    return game.shadows.isCasting(defined(entity.get(PointLight) ?? entity.get(SpotLight)))
  })
  expect(casting()).toEqual(['Bulb 1', 'Bulb 2'])
  for (const [maxLights, lights] of [
    [4, ['Bulb 1', 'Bulb 2', 'Bulb 3', 'Beam 1']], [1, ['Bulb 1']], [null, NAMES], [2, ['Bulb 1', 'Bulb 2']],
  ] as const) {
    game.shadows.maxLights = maxLights
    expect(casting()).toEqual(lights)
    renderFrame(game)
    expect(casting()).toEqual(lights)
  }
})

it('shows every shadow while a host draws through its own camera, as the editor does', async () => {
  const game = await rowOfLights({ maxLights: 1 })
  const freed = watchDisposal(nodesOf(allLights(game)))

  game.cameraRig.setViewCamera(new THREE.PerspectiveCamera())
  renderFrame(game)
  expectOwnMaps(allLights(game))
  expect(freed()).toBe(2)
  expect(game.shadows.policy.maxLights).toBe(1)

  game.cameraRig.setViewCamera(null)
  renderFrame(game)
  expect(nodesOf(allLights(game)).size).toBe(2)
})

it('gives the turn of a light that is destroyed to another, and frees the maps with the last one of a kind', async () => {
  const game = await rowOfLights({ maxLights: 1 })
  const freed = watchDisposal(nodesOf(allLights(game)))
  const first = lightOf(game, 'Bulb 1')
  defined(game.find('Bulb 1')).destroy()
  expect(first.shadow.shadowNode).toBeUndefined()
  stepFrame(game)
  expect(game.shadows.isCasting(defined(defined(game.find('Bulb 2')).get(PointLight)))).toBe(true)
  expect(freed()).toBe(0)

  defined(game.find('Bulb 2')).destroy()
  defined(game.find('Bulb 3')).destroy()
  expect(freed()).toBe(1)
})

it.each(['off', 'unload', '2d', 'dispose'] as const)('frees the shared maps on %s', async (end) => {
  const game = await rowOfLights({ maxLights: 2 })
  const lights = allLights(game)
  const freed = watchDisposal(nodesOf(lights))
  if (end === 'off') game.shadows.quality = 'off'
  if (end === 'unload') game.unloadScene()
  if (end === '2d') loadScene(game, { waicaScene: 3, entities: [] }, LIGHTS)
  if (end === 'dispose') game.dispose()
  else renderFrame(game)
  expect(freed()).toBe(4)
  expect(lights.map((light) => light.castShadow)).toEqual([false, false, false, false, false])
})

it('starts the next scene with its own limit', async () => {
  const game = await rowOfLights({ maxLights: 1 })
  loadScene(game, scene3d([{ name: 'Bulb 1', components: [{ type: 'PointLight' }] }]), LIGHTS)
  renderFrame(game)
  expect(game.shadows.maxLights).toBeNull()
  expect(lightOf(game, 'Bulb 1').shadow.shadowNode).toBeInstanceOf(THREE.PointShadowNode)
})
