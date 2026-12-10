// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module — same technique as navigation-grid.test.ts.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import {
  authoringDefaults,
  componentSpaceOf,
  Game,
  Hitbox,
  installArchetype,
  loadScene,
  resetRegistries,
  RUNTIME_BRIDGE_SYMBOL,
  Solid,
  StateMachine,
  type Entity,
  type PrefabJson,
  type RuntimeBridge,
  type RuntimeBridgeActivation,
  type SceneEntityJson,
  type SceneRenderJson,
} from '@waica/engine'
import { Health } from './health'
import { PlatformerMotor } from './platformer-motor'
import { Projectile } from './projectile'
import { Shooter } from './shooter'
import { TopDownMotor } from './topdown-motor'
import { TOPDOWN_PLAYER_ROLE, TOPDOWN_PLAYER_STATE_GRAPH } from './topdown-player-states'
import { defined } from '../../engine/src/test-support'

// Issue #201: a Projectile flies on its own and a Shooter fires it, in a 2D
// scene. 3D is projectile-3d.test.ts.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

/** The shot every Shooter here fires: 6 units per second, 3 units of range, hurting `enemy`. */
const SHOT: PrefabJson = {
  waicaPrefab: 1,
  type: 'object',
  components: [
    { type: 'Hitbox', props: { layer: 'projectile', collidesWith: ['enemy'], width: 0.2, height: 0.2 } },
    { type: 'Projectile', props: { speed: 6, range: 3, hitSound: 'hit' } },
  ],
}

const COMPONENTS = { Hitbox, Solid, StateMachine, Health, PlatformerMotor, TopDownMotor, Projectile, Shooter }

interface World {
  game: Game
  step: (frames?: number) => void
  press: (action: string) => void
  /** Every sound played so far, with where. */
  sounds: () => Array<{ name: string; at: unknown }>
}

const games: Game[] = []

/** A real paused Game with `entities` loaded over this file's registry, driven through its Runtime Bridge. */
function world(entities: SceneEntityJson[], prefabs: Record<string, PrefabJson> = { 'objects/shot': SHOT }, render: SceneRenderJson = {}): World {
  const registered: RuntimeBridge[] = []
  const activation: RuntimeBridgeActivation = { protocolVersion: 1, register: (bridge) => registered.push(bridge), unregister: () => {} }
  Object.defineProperty(globalThis, RUNTIME_BRIDGE_SYMBOL, { configurable: true, value: activation })
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, bindings: { shoot: ['KeyF'], up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'] } })
  games.push(game)
  loadScene(game, { waicaScene: 3, render, entities }, { components: COMPONENTS, prefabs })
  const play = vi.spyOn(game.audio, 'play')
  const sounds = (): Array<{ name: string; at: unknown }> => play.mock.calls.map(([name, options]) => ({ name, at: options?.at }))
  game.start()
  const bridge = defined(registered[0])
  return {
    game,
    sounds,
    step: (frames = 1) => bridge.control({ operation: 'step', frames }),
    press: (action) => {
      bridge.control({ operation: 'press', action })
      bridge.control({ operation: 'step', frames: 1 })
    },
  }
}

/** A loose shot at `x`, flying east at 6 units per second for 3 units. */
const shot = (x = 0, props: Partial<Projectile> = {}): SceneEntityJson => ({
  name: 'Shot',
  position: [x, 0],
  components: [...SHOT.components.slice(0, 1), { type: 'Projectile', props: { speed: 6, range: 3, hitSound: 'hit', ...props } }],
})

const wall = (x: number): SceneEntityJson => ({ name: 'Wall', position: [x, 0], components: [{ type: 'Solid', props: { width: 1, height: 3 } }] })

const target = (name: string, x: number, layer = 'enemy'): SceneEntityJson => ({
  name,
  position: [x, 0],
  components: [
    { type: 'Hitbox', props: { layer, collidesWith: [], width: 0.8, height: 0.8 } },
    { type: 'Health', props: { max: 3 } },
  ],
})

const found = (game: Game, name: string): Entity => defined(game.find(name), name)

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  installArchetype({ roles: { player: TOPDOWN_PLAYER_ROLE } })
})

afterEach(() => {
  for (const game of games.splice(0)) game.dispose()
  delete (globalThis as Record<PropertyKey, unknown>)[RUNTIME_BRIDGE_SYMBOL]
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetRegistries()
})

describe('Projectile: the component', () => {
  it('runs in both spaces with its documented defaults', () => {
    expect(componentSpaceOf(Projectile)).toBe('both')
    expect(authoringDefaults(Projectile)).toEqual({ speed: 12, damage: 1, range: 12, hitSound: '' })
  })
})

describe('Projectile: flight', () => {
  it('flies `speed` units per second along its facing and is gone, silently, after `range`', () => {
    const { game, step, sounds } = world([shot()])
    const flying = found(game, 'Shot')
    step(29)
    expect(flying.alive).toBe(true)
    expect(flying.position.x).toBeCloseTo(2.9, 5)
    step(2)
    expect(flying.alive).toBe(false)
    expect(sounds()).toEqual([])
  })

  it('flies west, mirrored, along a launched direction of any length', () => {
    const { game, step } = world([shot()])
    const flying = found(game, 'Shot')
    flying.get(Projectile)?.launch({ x: -5, y: 0, z: 9 })
    step(10)
    expect(flying.position.x).toBeCloseTo(-1, 5)
    expect(flying.position.y).toBe(0)
    expect(flying.scale.x).toBe(-1)
  })

  it('stops at the face of a Solid and plays hitSound there', () => {
    const { game, step, sounds } = world([shot(0, { speed: 24 }), wall(2)])
    const flying = found(game, 'Shot')
    step(10)
    expect(flying.alive).toBe(false)
    expect(flying.position.x).toBeCloseTo(1.5, 5)
    expect(sounds()).toEqual([{ name: 'hit', at: { x: 1.5, y: 0, z: flying.position.z } }])
  })
})

describe('Projectile: isometric art and authoring mistakes', () => {
  it('mirrors by where it flies on screen in an isometric scene', () => {
    const { game } = world([shot()], undefined, { projection: 'isometric' })
    const projectile = defined(found(game, 'Shot').get(Projectile))
    projectile.launch({ x: 0, y: 1, z: 0 }) // logical +y is 'sw': down and to the left on screen
    expect(projectile.entity.scale.x).toBe(-1)
    projectile.launch({ x: 1, y: -1, z: 0 }) // 'e': straight to the right
    expect(projectile.entity.scale.x).toBe(1)
  })

  it('is gone, warning, when its speed is not above 0', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, step } = world([shot(0, { speed: 0 })])
    step(1)
    expect(game.find('Shot')).toBeUndefined()
    expect(warn.mock.calls).toEqual([['[waica] Projectile on "Shot": its speed is not above 0, so it is gone.']])
  })
})

describe('Projectile: what it hurts', () => {
  it('deals `damage` to a Health its Hitbox mask names, and is gone', () => {
    const { game, step } = world([shot(0, { damage: 2 }), target('Slime', 1)])
    const flying = found(game, 'Shot')
    step(10)
    expect(found(game, 'Slime').get(Health)?.current).toBe(1)
    expect(flying.alive).toBe(false)
  })

  it('flies through a Hitbox its mask does not name', () => {
    const { game, step } = world([shot(), target('Villager', 1, 'npc')])
    step(20)
    expect(found(game, 'Villager').get(Health)?.current).toBe(3)
    expect(found(game, 'Shot').alive).toBe(true)
  })

  it('never hurts its shooter, even overlapping it', () => {
    const { game, step } = world([target('Gunner', 0), shot(0.3)])
    const gunner = found(game, 'Gunner')
    found(game, 'Shot').get(Projectile)?.launch({ x: 1, y: 0, z: 0 }, gunner)
    step(2)
    expect(gunner.get(Health)?.current).toBe(3)
    expect(found(game, 'Shot').alive).toBe(true)
  })

  it('dies at the wall it was fired into point-blank, sweeping from its shooter', () => {
    const { game, step } = world([target('Gunner', 0), wall(1.2), shot(1)])
    const flying = found(game, 'Shot')
    flying.get(Projectile)?.launch({ x: 1, y: 0, z: 0 }, found(game, 'Gunner'))
    step(1)
    expect(flying.alive).toBe(false)
    expect(flying.position.x).toBeCloseTo(0.7, 5)
  })
})

/** A Shooter of `objects/shot` on an entity at `x` with `components` before it. */
const gunner = (props: Partial<Shooter>, components: SceneEntityJson['components'] = [], x = 0): SceneEntityJson => ({
  name: 'Gunner',
  position: [x, 0],
  components: [...components, { type: 'Shooter', props: { projectile: 'objects/shot', ...props } }],
})

/** The stock top-down player at `x`, `y`. */
const player = (x: number, y = 0): SceneEntityJson => ({
  name: 'Player',
  position: [x, y],
  components: [
    { type: 'TopDownMotor' },
    { type: 'StateMachine', props: { role: 'player', initial: TOPDOWN_PLAYER_STATE_GRAPH.initial, states: structuredClone(TOPDOWN_PLAYER_STATE_GRAPH.states) } },
    { type: 'Hitbox', props: { layer: 'player', collidesWith: ['*'], width: 0.8, height: 0.8 } },
  ],
})

/** The Projectile of the shot `name`. */
const projectileOf = (game: Game, name: string): Projectile => defined(found(game, name).get(Projectile))

describe('Shooter: the component', () => {
  it('runs in both spaces with its documented defaults, after the StateMachine', () => {
    expect(componentSpaceOf(Shooter)).toBe('both')
    expect(Shooter.updateAfter).toEqual(['StateMachine'])
    expect(authoringDefaults(Shooter)).toEqual({
      projectile: '',
      action: '',
      aim: 'facing',
      range: 8,
      cooldown: 0.5,
      muzzle: 0.6,
      shotSound: '',
    })
  })
})

describe('Shooter: on an action', () => {
  it('fires the prefab along the PlatformerMotor facing, once per cooldown, playing shotSound', () => {
    const { game, press, step, sounds } = world([gunner({ action: 'shoot', cooldown: 0.5, muzzle: 0.5, shotSound: 'pew' }, [{ type: 'PlatformerMotor' }])])
    const shooter = found(game, 'Gunner')
    defined(shooter.get(PlatformerMotor)).facing = -1
    press('shoot')
    const first = projectileOf(game, 'Gunner-shot-1')
    expect(first.direction).toEqual({ x: -1, y: 0, z: 0 })
    expect(first.shooter).toBe(shooter)
    expect(first.entity.position.x).toBeLessThanOrEqual(-0.5)
    expect(sounds()).toEqual([{ name: 'pew', at: shooter }])
    press('shoot')
    expect(game.find('Gunner-shot-2')).toBeUndefined()
    step(30)
    press('shoot')
    expect(projectileOf(game, 'Gunner-shot-2').direction.x).toBe(-1)
  })

  it('fires along a grid motor facing', () => {
    const { game, press } = world([gunner({ action: 'shoot' }, [{ type: 'TopDownMotor' }])])
    defined(found(game, 'Gunner').get(TopDownMotor)).facing = 'n'
    press('shoot')
    const { x, y } = projectileOf(game, 'Gunner-shot-1').direction
    expect([x, y]).toEqual([0, 1])
  })
})

describe('Shooter: on its own', () => {
  it('fires west from a turret at scale -1 every cooldown, only while a player is within range', () => {
    const turret: SceneEntityJson = { ...gunner({ range: 4, cooldown: 1 }), name: 'Turret', scale: [-1, 1, 1] }
    const { game, step } = world([turret, player(-6)])
    const spawn = vi.spyOn(game, 'spawnPrefab')
    step(60)
    expect(spawn).not.toHaveBeenCalled()
    found(game, 'Player').position.x = -3
    step(1)
    expect(projectileOf(game, 'Turret-shot-1').direction).toEqual({ x: -1, y: 0, z: 0 })
    step(59)
    expect(spawn).toHaveBeenCalledTimes(1)
    step(1)
    expect(spawn).toHaveBeenCalledTimes(2)
  })

  it('aims at the player with aim:"player"', () => {
    const { game, step } = world([gunner({ aim: 'player', range: 6 }), player(-3, 3)])
    step(1)
    const { x, y } = projectileOf(game, 'Gunner-shot-1').direction
    expect(x).toBeCloseTo(-Math.SQRT1_2, 5)
    expect(y).toBeCloseTo(Math.SQRT1_2, 5)
  })
})

/** Prefabs a Shooter cannot fire: one with no Projectile, one whose Projectile does not move. */
const BROKEN: Record<string, PrefabJson> = {
  'objects/plain': { waicaPrefab: 1, type: 'object', components: [] },
  'objects/still': { waicaPrefab: 1, type: 'object', components: [{ type: 'Projectile', props: { speed: 0 } }] },
}

describe('Shooter: authoring mistakes', () => {
  it.each([
    ['', 'no projectile prefab is set, so it never fires'],
    ['objects/missing', 'there is no prefab "objects/missing", so it never fires'],
    ['objects/plain', 'the prefab "objects/plain" has no Projectile, so it never fires'],
    ['objects/still', 'the Projectile of "objects/still" has no speed, so it never fires'],
  ])('warns once, and only once in all, when the prefab is %j', (projectile, problem) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { press, step } = world([gunner({ action: 'shoot', projectile, cooldown: 0 })], BROKEN)
    press('shoot')
    step(1)
    press('shoot')
    expect(warn.mock.calls).toEqual([[`[waica] Shooter on "Gunner": ${problem}.`]])
  })

  it('leaves nothing behind, and stops trying, when it cannot fire the prefab', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, step } = world([gunner({ projectile: 'objects/plain', cooldown: 0.1 }), player(-3)], BROKEN)
    const spawn = vi.spyOn(game, 'spawnPrefab')
    step(60)
    expect(game.entities.map((entity) => entity.name)).toEqual(['Gunner', 'Player'])
    expect(spawn).toHaveBeenCalledTimes(1)
  })
})
