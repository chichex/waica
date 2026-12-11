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
  StateMachine,
  type Entity,
  type PrefabJson,
  type RuntimeBridge,
  type RuntimeBridgeActivation,
  type SceneEntityJson,
} from '@waica/engine'
import { Health } from './health'
import { isSpawnEvent, Spawner, type SpawnEvent } from './spawner'
import { TopDownMotor } from './topdown-motor'
import { TOPDOWN_PLAYER_ROLE, TOPDOWN_PLAYER_STATE_GRAPH } from './topdown-player-states'
import { defined } from '../../engine/src/test-support'

// Issue #201: a Spawner spawns a prefab every few seconds, keeping at most
// `max` alive, stopping after `total`, and only while a player is near when
// it has a range. The 3D case is at the end.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

/** What the nest here spawns: a 1-health blob. */
const BLOB: PrefabJson = { waicaPrefab: 1, type: 'character', components: [{ type: 'Health', props: { max: 1 } }] }

interface World {
  game: Game
  step: (frames?: number) => void
  /** Every spawn event so far. */
  events: SpawnEvent[]
  /** The living entities the nest spawned, by name. */
  spawned: () => string[]
}

const games: Game[] = []

/** A real paused Game with `entities` loaded, and `prefabs` next to the blob, driven through its Runtime Bridge. */
function world(entities: SceneEntityJson[], prefabs: Record<string, PrefabJson> = {}): World {
  const registered: RuntimeBridge[] = []
  const activation: RuntimeBridgeActivation = { protocolVersion: 1, register: (bridge) => registered.push(bridge), unregister: () => {} }
  Object.defineProperty(globalThis, RUNTIME_BRIDGE_SYMBOL, { configurable: true, value: activation })
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, bindings: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'] } })
  games.push(game)
  const components = { Hitbox, StateMachine, Health, TopDownMotor, Spawner }
  loadScene(game, { waicaScene: 3, entities }, { components, prefabs: { 'characters/blob': BLOB, ...prefabs } })
  const events: SpawnEvent[] = []
  game.events.on('spawn', (payload) => {
    if (isSpawnEvent(payload)) events.push(payload)
  })
  game.start()
  const bridge = defined(registered[0])
  return {
    game,
    events,
    step: (frames = 1) => bridge.control({ operation: 'step', frames }),
    spawned: () => game.entities.filter((entity) => entity.name.startsWith('Nest-')).map((entity) => entity.name),
  }
}

/** A nest at (2, 3) spawning blobs. */
const nest = (props: Partial<Spawner>): SceneEntityJson => ({
  name: 'Nest',
  position: [2, 3],
  components: [{ type: 'Spawner', props: { prefab: 'characters/blob', ...props } }],
})

/** The stock top-down player at `x`. */
const player = (x: number): SceneEntityJson => ({
  name: 'Player',
  position: [x, 3],
  components: [
    { type: 'TopDownMotor' },
    { type: 'StateMachine', props: { role: 'player', initial: TOPDOWN_PLAYER_STATE_GRAPH.initial, states: structuredClone(TOPDOWN_PLAYER_STATE_GRAPH.states) } },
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

describe('Spawner: the component', () => {
  it('runs in both spaces with its documented defaults', () => {
    expect(componentSpaceOf(Spawner)).toBe('both')
    expect(authoringDefaults(Spawner)).toEqual({
      prefab: '',
      interval: 3,
      max: 3,
      total: 0,
      range: 0,
      offset: [0, 0, 0],
      spawnSound: '',
    })
  })
})

describe('Spawner: the timer', () => {
  it('spawns at once, at its offset, then every interval, emitting spawn and playing spawnSound there', () => {
    const { game, step, events, spawned } = world([nest({ interval: 1, offset: [0, -1, 5], spawnSound: 'plop' })])
    const play = vi.spyOn(game.audio, 'play')
    step(1)
    const first = found(game, 'Nest-1')
    expect([first.position.x, first.position.y]).toEqual([2, 2])
    expect(events).toEqual([{ spawner: found(game, 'Nest'), entity: first }])
    expect(play).toHaveBeenCalledWith('plop', { at: { x: 2, y: 2, z: first.position.z } })
    step(59)
    expect(spawned()).toEqual(['Nest-1'])
    step(1)
    expect(spawned()).toEqual(['Nest-1', 'Nest-2'])
  })

  it('keeps at most `max` alive, and fills a freed place `interval` seconds later', () => {
    const { game, step, spawned } = world([nest({ interval: 0.5, max: 2 })])
    step(120)
    expect(spawned()).toEqual(['Nest-1', 'Nest-2'])
    found(game, 'Nest-1').destroy()
    step(29)
    expect(spawned()).toEqual(['Nest-2'])
    const before = defined(found(game, 'Nest').get(Spawner)).spawns
    step(1)
    expect(spawned()).toEqual(['Nest-2', 'Nest-3'])
    expect(defined(found(game, 'Nest').get(Spawner)).spawns.map((entity) => entity.name)).toEqual(['Nest-2', 'Nest-3'])
    expect(before.map((entity) => entity.name)).toEqual(['Nest-2']) // a snapshot, not a live list
  })

  it('stops for good after `total`', () => {
    const { game, step, spawned } = world([nest({ interval: 0.1, max: 1, total: 2 })])
    step(1)
    found(game, 'Nest-1').destroy()
    step(10)
    found(game, 'Nest-2').destroy()
    step(120)
    expect(spawned()).toEqual([])
    expect(defined(found(game, 'Nest').get(Spawner)).spawned).toBe(2)
  })
})

describe('Spawner: range', () => {
  it('spawns only while a player is within range', () => {
    const { game, step, spawned } = world([nest({ interval: 1, range: 4 }), player(8)])
    step(120)
    expect(spawned()).toEqual([])
    found(game, 'Player').position.x = 5
    step(1)
    expect(spawned()).toEqual(['Nest-1'])
  })
})

describe('isSpawnEvent', () => {
  it('accepts only a payload naming two entities', () => {
    const { game, step, events } = world([nest({})])
    step(1)
    expect(isSpawnEvent(events[0])).toBe(true)
    const nestEntity = found(game, 'Nest')
    const rejected: Array<[string, unknown]> = [
      ['undefined', undefined],
      ['null', null],
      ['a name', 'Nest-1'],
      ['no entity', { spawner: nestEntity }],
      ['an entity name', { spawner: nestEntity, entity: 'Nest-1' }],
      ['a plain spawner', { spawner: {}, entity: nestEntity }],
    ]
    for (const [label, payload] of rejected) expect(isSpawnEvent(payload), label).toBe(false)
  })
})

describe('Spawner: authoring mistakes', () => {
  it.each([
    ['', 'no prefab is set'],
    ['characters/missing', 'there is no prefab "characters/missing"'],
  ])('warns once, and only once in all, when the prefab is %j', (prefab, problem) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { step } = world([nest({ prefab, interval: 0.1 })])
    step(30)
    expect(warn.mock.calls).toEqual([[`[waica] Spawner on "Nest": ${problem}, so it spawns nothing.`]])
  })
})

/** A prefab whose Spawner spawns `prefab` every 0.1 s, two at a time. */
const spawning = (prefab: string): PrefabJson => ({
  waicaPrefab: 1,
  type: 'object',
  components: [{ type: 'Spawner', props: { prefab, interval: 0.1, max: 2 } }],
})

describe('Spawner: prefabs that spawn themselves', () => {
  it('lets the Spawners of its own spawns spawn nothing, and warns once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, step } = world([{ name: 'Nest', prefab: 'objects/nest', position: [2, 3] }], { 'objects/nest': spawning('objects/nest') })
    step(30)
    expect(game.entities.map((entity) => entity.name)).toEqual(['Nest', 'Nest-1', 'Nest-2'])
    expect(warn.mock.calls).toEqual([['[waica] Spawner on "Nest": its spawns spawn "objects/nest" again, so theirs spawn nothing.']])
  })

  it('stops a loop between two prefabs once it comes round', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prefabs = { 'objects/egg': spawning('objects/hen'), 'objects/hen': spawning('objects/egg') }
    const { game, step } = world([{ name: 'Egg', prefab: 'objects/egg', position: [2, 3] }], prefabs)
    step(30)
    // Egg spawns two hens; each hen spawns two eggs, whose Spawners would spawn hens again.
    expect(game.entities.map((entity) => entity.name).sort()).toEqual(['Egg', 'Egg-1', 'Egg-1-1', 'Egg-1-2', 'Egg-2', 'Egg-2-1', 'Egg-2-2'])
    expect(warn.mock.calls).toEqual([
      ['[waica] Spawner on "Egg-1": its spawns spawn "objects/hen" again, so theirs spawn nothing.'],
      ['[waica] Spawner on "Egg-2": its spawns spawn "objects/hen" again, so theirs spawn nothing.'],
    ])
  })
})
