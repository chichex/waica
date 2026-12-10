// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The example has no dependency on three of its own, so the mock targets the
// engine's copy: the WebGPURenderer is the one thing happy-dom cannot host.
vi.mock(
  new URL('../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../packages/engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import {
  Game,
  installArchetype,
  resetRegistries,
  resolveComponentUpdateSchedule,
  StateMachine,
  type Entity,
  type PrefabJson,
  type SceneJson,
} from '@waica/engine'
import { PLATFORMER_BUNDLE, PLATFORMER_REGISTRY } from '@waica/archetype-platformer'
import { PlatformerMotor, Projectile } from '@waica/behaviors'
import controls from './controls.json'
import stats from './stats.json'
import player from './characters/player.character.json'
import bullet from './objects/bullet.object.json'
import { defined } from '../../../packages/engine/src/test-support'

// Issue #201: the example's player shoots with the behavior library's
// Shooter, and its bullet is a Projectile (they were project-owned Gun and
// Projectile components before).

const sceneFiles = import.meta.glob<SceneJson>('./scenes/*.scene.json', { eager: true, import: 'default' })
const prefabFiles = import.meta.glob<PrefabJson>(
  ['./characters/*.character.json', './objects/*.object.json', './tiles/*.tile.json'],
  { eager: true, import: 'default' },
)
const byName = <T,>(files: Record<string, T>, name: (path: string) => string): Record<string, T> =>
  Object.fromEntries(Object.entries(files).map(([path, file]) => [name(path), file]))
const scenes = byName(sceneFiles, (path) => path.slice('./scenes/'.length, -'.scene.json'.length))
const prefabs = byName(prefabFiles, (path) => path.slice(2, path.indexOf('.', 2)))

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

const DT = 1 / 60

/** The example on its own scene and prefabs, run frame by frame. */
function makeDemo(): { game: Game; player: Entity; seconds: (span: number) => void } {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  installArchetype(PLATFORMER_BUNDLE)
  const game = new Game({ canvas, bindings: controls.bindings, stats: stats.stats })
  game.registerSceneCatalog({ scenes, registry: { ...PLATFORMER_REGISTRY, prefabs } })
  expect(game.loadSceneByName('main')).toBe(true)
  const seconds = (span: number): void => {
    for (let t = 0; t < span - 1e-9; t += DT) (game as unknown as { runFrame(steps: number): void }).runFrame(1)
  }
  return { game, player: defined(game.find('Player'), 'the Player'), seconds }
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetRegistries()
})

describe('the platformer example gun (issue #201)', () => {
  it('fires after the StateMachine, whatever order the prefabs list their components in', () => {
    for (const prefab of [player, bullet]) {
      const names = prefab.components.map((component) => component.type)
      for (const source of [names, names.slice().reverse()]) {
        const result = resolveComponentUpdateSchedule(source, PLATFORMER_REGISTRY.components)
        expect(result.ok).toBe(true)
      }
    }
    const order = resolveComponentUpdateSchedule(player.components.map((component) => component.type), PLATFORMER_REGISTRY.components)
    expect(order.ok && order.order.indexOf('StateMachine') < order.order.indexOf('Shooter')).toBe(true)
  })

  it('shoots west on F after turning west, and the bullet kills the slime it reaches', () => {
    const { game, player: hero, seconds } = makeDemo()
    seconds(1.5)
    expect(defined(hero.get(StateMachine)).current).toBe('idle')
    defined(hero.get(PlatformerMotor)).facing = -1
    expect(game.input.injectAction('shoot', 'press')).toBe(true)
    seconds(DT)
    const shot = defined(defined(game.find('Player-shot-1'), 'the bullet').get(Projectile))
    expect(shot.direction).toEqual({ x: -1, y: 0, z: 0 })
    const slime = defined(game.find('Slime-1'), 'Slime-1')
    seconds(1)
    expect(slime.alive).toBe(false)
  })
})
