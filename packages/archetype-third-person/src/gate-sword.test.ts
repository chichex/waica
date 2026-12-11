// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { GltfModelBackend, installArchetype, loadScene, THREE, type Game, type RuntimeBridge } from '@waica/engine'
import { ready3dGame, runtimeBridgeOf, use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { THIRD_PERSON_ART } from './art'
import { THIRD_PERSON_BUNDLE } from './bundle'
import { THIRD_PERSON_BINDINGS } from './controls'
import { THIRD_PERSON_REGISTRY_DATA } from './registry-data'
import { THIRD_PERSON_SCENE } from './scene-default'

// Issue #299 (ADR 0050) dogfood: the Gate skeleton holds a sword hung from the
// `handslot.r` node of its real Skeleton Warrior glb.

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

it('hangs the sword from the skeleton’s right hand slot, which carries it through its walk', async () => {
  const { game, bridge } = await play()
  const skeleton = defined(game.find('Skeleton Gate'))
  const sword = defined(game.find('Gate Sword'))
  expect([sword.parent, sword.bone]).toEqual([skeleton, 'handslot.r'])
  expect(defined(game.find('Gate Sword Blade')).parent).toBe(sword)
  // three's name for the glTF node `handslot.r`: PropertyBinding.sanitizeNodeName drops the dot.
  const hand = defined(skeleton.node.getObjectByName('handslotr'), 'the hand slot node')
  const handAt = (): THREE.Vector3 => hand.getWorldPosition(new THREE.Vector3())
  const start = sword.position.clone()
  expect(sword.position.distanceTo(handAt())).toBeLessThan(1e-6)

  bridge.control({ operation: 'step', frames: 30 })

  expect(sword.position.distanceTo(start)).toBeGreaterThan(0.01)
  expect(sword.position.distanceTo(handAt())).toBeLessThan(1e-6)
})

it('goes with the skeleton when it is destroyed', async () => {
  const { game } = await play()
  defined(game.find('Skeleton Gate')).destroy()
  expect(['Gate Sword', 'Gate Sword Blade', 'Gate Sword Guard'].map((name) => game.find(name))).toEqual([undefined, undefined, undefined])
})
