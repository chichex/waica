// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, loadScene, RigidBody, type SceneJson } from '@waica/engine'
import { ready3dGame, runtimeBridgeOf, use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { THIRD_PERSON_BUNDLE } from './bundle'
import { THIRD_PERSON_BINDINGS } from './controls'
import { THIRD_PERSON_REGISTRY_DATA } from './registry-data'
import { THIRD_PERSON_BLANK_SCENE, THIRD_PERSON_SCENE } from './scene-default'

// Issue #336: the Knight walked diagonally across the blank scene's one ground
// box sank into it (0.22 under after one crossing) and lost its footing. The
// demo's 4-unit floor tiles held it up. Both scenes, the real Player prefab,
// held movement keys through the camera-relative CharacterMotor.

use3dTestEnvironment()
beforeEach(() => installArchetype(THIRD_PERSON_BUNDLE))

/** How far above its ground a kinematic body rests (the engine's REST_GAP: twice the controller's skin). */
const REST_GAP = 0.02

type Keys = readonly [string, string]

const OPPOSITE: Readonly<Record<string, string>> = { up: 'down', down: 'up', left: 'right', right: 'left' }

interface Walk {
  /** Where the Player starts, on the x/z ground plane. */
  from: [number, number]
  /** The two movement Actions it holds on the first leg; each leg after holds the opposite two. */
  keys: Keys
  legs: number
  stepsPerLeg: number
}

interface Trace {
  lowest: number
  highest: number
  airborne: number
  steps: number
}

/** The scene with its Player moved to `from`. */
function startingAt(scene: SceneJson, [x, z]: [number, number]): SceneJson {
  return { ...scene, entities: scene.entities.map((entity) => (entity.name === 'Player' ? { ...entity, position: [x, 0, z] } : entity)) }
}

/** Plays `scene`, settles the Player, then walks it back and forth along a diagonal, tracing its height at every step. */
async function walkDiagonal(scene: SceneJson, walk: Walk): Promise<Trace> {
  const { game } = await ready3dGame(undefined, undefined, { bindings: THIRD_PERSON_BINDINGS })
  const bridge = runtimeBridgeOf(game)
  loadScene(game, startingAt(scene, walk.from), THIRD_PERSON_REGISTRY_DATA)
  await game.assets.ready()
  bridge.control({ operation: 'step', frames: 10 })
  const player = defined(game.find('Player'))
  const body = defined(player.get(RigidBody))
  const trace: Trace = { lowest: Infinity, highest: -Infinity, airborne: 0, steps: 0 }
  let keys: Keys = walk.keys
  for (let leg = 0; leg < walk.legs; leg += 1) {
    for (const action of keys) bridge.control({ operation: 'hold', action })
    for (let step = 0; step < walk.stepsPerLeg; step += 1) {
      bridge.control({ operation: 'step' })
      trace.lowest = Math.min(trace.lowest, player.position.y)
      trace.highest = Math.max(trace.highest, player.position.y)
      if (!body.grounded) trace.airborne += 1
      trace.steps += 1
    }
    for (const action of keys) bridge.control({ operation: 'release', action })
    keys = [defined(OPPOSITE[keys[0]]), defined(OPPOSITE[keys[1]])]
  }
  return trace
}

// The Knight walks 6 units a second, 0.0707 a step on each axis: 250 steps cross the blank scene's 24-unit ground corner to corner.
it.each([
  ['down', 'right', [-9, -9]],
  ['up', 'right', [-9, 9]],
] as const)('walks the Knight across the blank scene holding %s and %s, there and back, at its resting height and grounded at every step', async (first, second, from) => {
  const trace = await walkDiagonal(THIRD_PERSON_BLANK_SCENE, { from: [...from], keys: [first, second], legs: 2, stepsPerLeg: 250 })

  expect(trace.steps).toBe(500)
  // The ground box's top is y = 0.
  expect(trace.lowest).toBeCloseTo(REST_GAP, 2)
  expect(trace.highest).toBeCloseTo(REST_GAP, 2)
  expect(trace.airborne).toBe(0)
})

// The south strip of the demo yard (z from 3.5 to 8.6) is out of every skeleton's Chaser range and clear of the columns and the platform.
it.each([
  ['down', 'right', [-8, 3.6]],
  ['up', 'right', [-8, 8.5]],
] as const)('walks the Knight across the demo yard’s floor tiles holding %s and %s, back and forth, at its resting height and grounded at every step', async (first, second, from) => {
  const trace = await walkDiagonal(THIRD_PERSON_SCENE, { from: [...from], keys: [first, second], legs: 6, stepsPerLeg: 70 })

  expect(trace.steps).toBe(420)
  // A floor tile's top is y = 0.05; the Player starts 0.05 inside it and rises onto it while it settles.
  expect(trace.lowest).toBeCloseTo(0.05 + REST_GAP, 2)
  expect(trace.highest).toBeCloseTo(0.05 + REST_GAP, 2)
  expect(trace.airborne).toBe(0)
})
