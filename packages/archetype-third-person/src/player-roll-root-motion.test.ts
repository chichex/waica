// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Animator, GltfModelBackend, installArchetype, loadScene, Model, type Game, type RuntimeBridge, type THREE } from '@waica/engine'
import { ready3dGame, runtimeBridgeOf, use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { THIRD_PERSON_ART } from './art'
import { THIRD_PERSON_BUNDLE } from './bundle'
import { THIRD_PERSON_BINDINGS } from './controls'
import { THIRD_PERSON_REGISTRY_DATA } from './registry-data'
import { THIRD_PERSON_BLANK_SCENE } from './scene-default'

// Issue #207: the Knight's Dodge_Forward carries its root 0.25 forward. With
// rootMotion the Player travels it and the mesh stays on the capsule; in place,
// the mesh runs 0.25 ahead of the capsule and slides back once the roll ends.

use3dTestEnvironment()
beforeEach(() => installArchetype(THIRD_PERSON_BUNDLE))
afterEach(() => {
  vi.unstubAllGlobals()
})

/** A `fetch` that serves the archetype's real glbs from its assets directory, at `/assets/<file>`. */
function serveAssets(): void {
  vi.stubGlobal('fetch', (request: RequestInfo | URL) => {
    const asked = request instanceof Request ? request.url : String(request)
    const file = THIRD_PERSON_ART.find((art) => asked.endsWith(`/assets/${art.file}`))?.file
    if (!file) return Promise.resolve(new Response('not found', { status: 404 }))
    return Promise.resolve(new Response(readFileSync(`${import.meta.dirname}/../assets/${file}`), { status: 200 }))
  })
}

/** The blank scene played with the real Knight; `inPlace` takes root motion off its dodge before the glb settles. */
async function play(inPlace: boolean): Promise<{ game: Game; bridge: RuntimeBridge }> {
  serveAssets()
  const { game } = await ready3dGame(undefined, undefined, { bindings: THIRD_PERSON_BINDINGS, models: new GltfModelBackend() })
  const bridge = runtimeBridgeOf(game)
  const files = new Map(THIRD_PERSON_ART.map((art) => [art.uri, `/assets/${art.file}`]))
  loadScene(game, THIRD_PERSON_BLANK_SCENE, { ...THIRD_PERSON_REGISTRY_DATA, resolveAsset: (uri) => files.get(uri) ?? uri })
  const animator = defined(defined(game.find('Player')).get(Animator))
  if (inPlace) animator.clips = { ...animator.clips, Dodge_Forward: { loop: false, fade: 0.05 } }
  await game.assets.ready()
  bridge.control({ operation: 'step', frames: 10 })
  return { game, bridge }
}

/** The Knight's root bone: KayKit's `root`, the top of its skeleton. */
function rootBone(game: Game): THREE.Object3D {
  const handle = defined(defined(defined(game.find('Player')).get(Model)).handle)
  return defined(handle.root.getObjectByName('root'), 'the Knight’s root bone')
}

interface RollTrace {
  /** How far the Player traveled along +z from the press to the end of the trace. */
  travel: number
  /** The farthest the root bone got from the entity on z, in its rig's space, at any step. */
  drift: number
  /** Where the root bone sits on z at the end of the trace. */
  rootAtEnd: number
}

/** Presses dodge with no direction held (a roll along the facing, +z) and traces `steps` steps. */
function roll(game: Game, bridge: RuntimeBridge, steps: number): RollTrace {
  const player = defined(game.find('Player'))
  const start = player.position.z
  const root = rootBone(game)
  let drift = 0
  bridge.control({ operation: 'press', action: 'dodge' })
  for (let frame = 0; frame < steps; frame += 1) {
    bridge.control({ operation: 'step' })
    if (frame === 0) bridge.control({ operation: 'release', action: 'dodge' })
    drift = Math.max(drift, Math.abs(root.position.z), Math.abs(root.position.x))
  }
  return { travel: player.position.z - start, drift, rootAtEnd: root.position.z }
}

it('rolls the Knight by Dodge_Forward’s root travel too: the mesh never leaves the capsule (issue #207)', async () => {
  const shipped = await play(false)
  const inPlace = await play(true)

  // The roll lasts the motor's 0.5 s; 40 steps more cover the fade back to Locomotion.
  const moved = roll(shipped.game, shipped.bridge, 70)
  const still = roll(inPlace.game, inPlace.bridge, 70)

  // In place, the clip carries the root 0.25 ahead of the capsule, and the fade back to Locomotion slides it home.
  expect(still.drift).toBeGreaterThan(0.24)
  expect(Math.abs(still.rootAtEnd)).toBeLessThan(1e-6)
  // With root motion the root holds still and the Player travels those 0.25 instead (a little less: the 0.05 s fade in weighs the start).
  expect(moved.drift).toBeLessThan(1e-6)
  expect(moved.travel - still.travel).toBeGreaterThan(0.22)
  expect(moved.travel - still.travel).toBeLessThanOrEqual(0.25)
  // The motor still rolls it: dodgeSpeed 10 for 0.5 s.
  expect(still.travel).toBeGreaterThan(4.5)
})
