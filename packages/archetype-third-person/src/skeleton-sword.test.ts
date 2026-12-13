// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { GltfModelBackend, installArchetype, loadScene, Model, prefabInstanceRoot, THREE, type Entity, type Game, type RuntimeBridge } from '@waica/engine'
import { ready3dGame, runtimeBridgeOf, use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { THIRD_PERSON_ART } from './art'
import { THIRD_PERSON_BUNDLE } from './bundle'
import { THIRD_PERSON_BINDINGS } from './controls'
import { THIRD_PERSON_REGISTRY_DATA } from './registry-data'
import { SWORD_STEEL } from './prefabs'
import { GILDED_BLADE, THIRD_PERSON_SCENE } from './scene-default'

// Issue #299 (ADR 0050) and issue #362 (ADR 0061) dogfood: every skeleton's
// prefab holds a sword hung from the `handslot.r` node of its real Skeleton
// Warrior glb, and the gate's instance gilds its blade through a child override.

use3dTestEnvironment()
beforeEach(() => installArchetype(THIRD_PERSON_BUNDLE))
afterEach(() => {
  vi.unstubAllGlobals()
})

/** The demo played with the real glbs, served from the archetype's assets directory. */
async function play(): Promise<{ game: Game; bridge: RuntimeBridge }> {
  vi.stubGlobal('fetch', (request: RequestInfo | URL) => {
    const asked = request instanceof Request ? request.url : String(request)
    const file = THIRD_PERSON_ART.find((art) => asked.endsWith(`/assets/${art.file}`))?.file
    if (!file) return Promise.resolve(new Response('not found', { status: 404 }))
    return Promise.resolve(new Response(readFileSync(`${import.meta.dirname}/../assets/${file}`), { status: 200 }))
  })
  const { game } = await ready3dGame(undefined, undefined, { bindings: THIRD_PERSON_BINDINGS, models: new GltfModelBackend() })
  const bridge = runtimeBridgeOf(game)
  const files = new Map(THIRD_PERSON_ART.map((art) => [art.uri, `/assets/${art.file}`]))
  loadScene(game, THIRD_PERSON_SCENE, { ...THIRD_PERSON_REGISTRY_DATA, resolveAsset: (uri) => files.get(uri) ?? uri })
  await game.assets.ready()
  bridge.control({ operation: 'step', frames: 10 })
  return { game, bridge }
}

const SKELETONS = ['Skeleton West', 'Skeleton East', 'Skeleton Gate']

/** A prefab child of `entity`, by the name its prefab gives it. */
const childOf = (entity: Entity, name: string): Entity => defined(entity.children.find((child) => child.name === name), `${entity.name} › ${name}`)

it('hangs each skeleton’s sword from its right hand slot, which carries it through its walk', async () => {
  const { game, bridge } = await play()
  const swords = SKELETONS.map((name) => {
    const skeleton = defined(game.find(name))
    const sword = childOf(skeleton, 'Sword')
    expect([sword.parent, sword.bone, prefabInstanceRoot(sword)]).toEqual([skeleton, 'handslot.r', skeleton])
    expect(childOf(sword, 'Blade').parent).toBe(sword)
    // three's name for the glTF node `handslot.r`: PropertyBinding.sanitizeNodeName drops the dot.
    const hand = defined(skeleton.node.getObjectByName('handslotr'), 'the hand slot node')
    return { sword, start: sword.position.clone(), handAt: (): THREE.Vector3 => hand.getWorldPosition(new THREE.Vector3()) }
  })
  for (const { sword, handAt } of swords) expect(sword.position.distanceTo(handAt())).toBeLessThan(1e-6)

  bridge.control({ operation: 'step', frames: 30 })

  for (const { sword, start, handAt } of swords) {
    expect(sword.position.distanceTo(start)).toBeGreaterThan(0.01)
    expect(sword.position.distanceTo(handAt())).toBeLessThan(1e-6)
  }
})

it('gilds the gate skeleton’s blade alone, through its child override', async () => {
  const { game } = await play()
  const bladeColor = (name: string) => defined(childOf(childOf(defined(game.find(name)), 'Sword'), 'Blade').get(Model)).color
  expect(SKELETONS.map(bladeColor)).toEqual([SWORD_STEEL, SWORD_STEEL, GILDED_BLADE])
})

it('goes with its skeleton when it is destroyed, leaving the others’', async () => {
  const { game } = await play()
  defined(game.find('Skeleton Gate')).destroy()
  expect(game.entities.filter((entity) => entity.name === 'Sword').map((sword) => sword.parent?.name)).toEqual(['Skeleton West', 'Skeleton East'])
  expect(game.entities.filter((entity) => entity.name === 'Blade')).toHaveLength(2)
})
