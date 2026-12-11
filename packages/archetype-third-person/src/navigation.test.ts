// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { installArchetype, loadScene, StateMachine, type Entity, type Game, type RuntimeBridge, type SceneEntityJson, type SceneJson } from '@waica/engine'
import { ready3dGame, runtimeBridgeOf, use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { THIRD_PERSON_BUNDLE } from './bundle'
import { THIRD_PERSON_BINDINGS } from './controls'
import { THIRD_PERSON_REGISTRY_DATA } from './registry-data'
import { THIRD_PERSON_SCENE } from './scene-default'

// Issue #208: the demo's skeletons reach the Player around the courtyard's
// obstacles: up the step onto the raised platform, and around a column.

use3dTestEnvironment()
beforeEach(() => installArchetype(THIRD_PERSON_BUNDLE))

type Xyz = [number, number, number]

/** The courtyard with one skeleton, placed at `skeleton`, and the Player at `player`, both standing still until the skeleton sees it. */
function courtyard(name: string, skeleton: Xyz, player: Xyz): SceneJson {
  const entities = THIRD_PERSON_SCENE.entities
    .filter((entity) => entity.prefab !== 'characters/skeleton' || entity.name === name)
    .map((entity): SceneEntityJson => {
      if (entity.name === name) return { ...entity, position: skeleton }
      return entity.name === 'Player' ? { ...entity, position: player } : entity
    })
  return { ...THIRD_PERSON_SCENE, entities }
}

async function play(scene: SceneJson): Promise<{ game: Game; bridge: RuntimeBridge }> {
  const { game } = await ready3dGame(undefined, undefined, { bindings: THIRD_PERSON_BINDINGS })
  const bridge = runtimeBridgeOf(game)
  loadScene(game, scene, THIRD_PERSON_REGISTRY_DATA)
  await game.assets.ready()
  return { game, bridge }
}

const stateOf = (entity: Entity): string | undefined => entity.get(StateMachine)?.current

/** Steps until the skeleton winds up a strike (the Player within its reach), at most `limit` steps; how many it took. */
function stepsToWindup(bridge: RuntimeBridge, skeleton: Entity, limit: number): number {
  for (let steps = 0; steps < limit; steps += 1) {
    if (stateOf(skeleton) === 'windup') return steps
    bridge.control({ operation: 'step' })
  }
  throw new Error(`the skeleton never wound up within ${limit} steps; it is ${stateOf(skeleton)} at ${JSON.stringify(skeleton.position)}`)
}

it('sends Skeleton East around the platform’s edge and up the step to strike the Player on the platform', async () => {
  // The Player on the platform's east side, clear of the goal chest's sensor and out of reach from the step; the skeleton on the floor west of the platform.
  const { game, bridge } = await play(courtyard('Skeleton East', [3, 0, -6], [7.75, 0.5, -5.5]))
  const skeleton = defined(game.find('Skeleton East'))

  const steps = stepsToWindup(bridge, skeleton, 600)

  // The straight line crosses the platform's 0.45 edge, which no body climbs: the skeleton went round to the step and up.
  expect(steps).toBeGreaterThan(60)
  expect(skeleton.position.y).toBeGreaterThan(0.4)
  expect(skeleton.position.x).toBeGreaterThan(3.8)
})

it('walks a skeleton around Column East to the Player hiding behind it', async () => {
  const { game, bridge } = await play(courtyard('Skeleton Gate', [5, 0, -0.8], [5, 0, 3]))
  const skeleton = defined(game.find('Skeleton Gate'))

  stepsToWindup(bridge, skeleton, 600)

  // The column spans z 0.25 to 1.75: the skeleton strikes from south of it, beside the Player.
  expect(skeleton.position.z).toBeGreaterThan(1.75)
})

it('walks a skeleton back to its rail after a chase, around the column in the way', async () => {
  // Skeleton West paces x -7.5 to -2.5 on z -4.5; a Player beside Column West draws it off the rail, then leaves its sight.
  const { game, bridge } = await play(courtyard('Skeleton West', [-5, 0, -4.5], [-6, 0, -7.6]))
  const skeleton = defined(game.find('Skeleton West'))
  const player = defined(game.find('Player'))
  stepsToWindup(bridge, skeleton, 600)

  player.position.set(6, 0, 6)
  bridge.control({ operation: 'step', frames: 600 })

  expect(stateOf(skeleton)).toBe('patrol')
  expect(skeleton.position.z).toBeCloseTo(-4.5, 1)
  expect(skeleton.position.x).toBeGreaterThan(-7.5 - 0.2)
  expect(skeleton.position.x).toBeLessThan(-2.5 + 0.2)
})
