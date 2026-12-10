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
  resetRegistries,
  RUNTIME_BRIDGE_SYMBOL,
  Solid,
  StateMachine,
  type Entity,
  type RuntimeBridge,
  type RuntimeBridgeActivation,
  type StatValue,
} from '@waica/engine'
import { Door, type DoorEvent } from './door'
import { Interactable } from './interactable'
import { TopDownMotor } from './topdown-motor'
import { TOPDOWN_PLAYER_ROLE, TOPDOWN_PLAYER_STATE_GRAPH } from './topdown-player-states'
import { defined } from '../../engine/src/test-support'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

interface Harness {
  game: Game
  player: Entity
  /** Every door event emitted so far, in order. */
  events: Array<{ name: string; event: DoorEvent }>
  step(frames?: number): void
  hold(action: string): void
  release(action: string): void
  press(action: string): void
  door(props?: Partial<Door>, extra?: (entity: Entity) => void): Entity
}

const games: Game[] = []

/** A real Game on a 640 × 360 canvas with the given stats, and where its Runtime Bridge registers once it starts. */
function makeGame(stats: Record<string, StatValue>): { game: Game; registered: RuntimeBridge[] } {
  const registered: RuntimeBridge[] = []
  const activation: RuntimeBridgeActivation = {
    protocolVersion: 1,
    register: (bridge) => registered.push(bridge),
    unregister: () => {},
  }
  Object.defineProperty(globalThis, RUNTIME_BRIDGE_SYMBOL, { configurable: true, value: activation })
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const bindings = { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], interact: ['KeyE'] }
  const game = new Game({ canvas, bindings, stats })
  games.push(game)
  return { game, registered }
}

/** The stock top-down player at the origin: its role, its TopDownMotor footprint and a `player` Hitbox. */
function spawnPlayer(game: Game): Entity {
  const player = game.spawn('Player')
  player.add(TopDownMotor)
  player.add(StateMachine, {
    role: 'player',
    initial: TOPDOWN_PLAYER_STATE_GRAPH.initial,
    states: structuredClone(TOPDOWN_PLAYER_STATE_GRAPH.states),
  })
  player.add(Hitbox, { layer: 'player', collidesWith: ['*'], width: 0.8, height: 0.8 })
  return player
}

/**
 * A top-down player in a real Game, driven through the Runtime Bridge.
 * Doors go 2 units north of it: a 1 × 0.6 Solid, like the fence.
 */
function makeHarness(stats: Record<string, StatValue> = { keys: 0 }): Harness {
  const { game, registered } = makeGame(stats)
  const events: Harness['events'] = []
  for (const name of ['door-open', 'door-locked']) {
    game.events.on(name, (event) => events.push({ name, event: event as DoorEvent }))
  }
  const player = spawnPlayer(game)
  game.start()
  const bridge = defined(registered[0])
  return {
    game,
    player,
    events,
    step: (frames = 1) => bridge.control({ operation: 'step', frames }),
    hold: (action) => bridge.control({ operation: 'hold', action }),
    release: (action) => bridge.control({ operation: 'release', action }),
    press: (action) => {
      bridge.control({ operation: 'press', action })
      bridge.control({ operation: 'step', frames: 1 })
    },
    door(props = {}, extra) {
      const door = game.spawn('Gate')
      door.position.set(0, 2, 0)
      extra?.(door)
      door.add(Solid, { width: 1, height: 0.6 })
      door.add<Door>(Door, props)
      return door
    },
  }
}

/** Walks the player north into whatever is ahead for one second. */
function walkNorth(harness: Harness): void {
  harness.hold('up')
  harness.step(60)
  harness.release('up')
  harness.step(1)
}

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

describe('Door: the component', () => {
  it('runs in both spaces and keeps its runtime flags out of the authored defaults', () => {
    expect(componentSpaceOf(Door)).toBe('both')
    expect(authoringDefaults(Door)).toEqual({
      trigger: 'touch',
      key: '',
      cost: 1,
      consume: true,
      reach: 0.25,
      openStat: '',
      openSound: '',
      lockedSound: '',
    })
  })
})

describe('Door: touch while locked', () => {
  it('blocks the way while locked and refuses once per touch', () => {
    const harness = makeHarness()
    const gate = harness.door({ key: 'keys' })

    walkNorth(harness)

    expect(gate.alive).toBe(true)
    expect(harness.player.position.y).toBeLessThan(2 - 0.3)
    expect(harness.events.map(({ name }) => name)).toEqual(['door-locked'])
    expect(harness.events[0]?.event).toEqual({ entity: gate, by: harness.player })

    harness.player.position.set(0, -2, 0)
    harness.step(1)
    walkNorth(harness)
    expect(harness.events.map(({ name }) => name)).toEqual(['door-locked', 'door-locked'])
  })

  it('does nothing with nobody in reach', () => {
    const harness = makeHarness({ keys: 1 })
    const gate = harness.door({ key: 'keys', reach: 0 })
    harness.step(30)
    expect(gate.alive).toBe(true)
    expect(harness.events).toEqual([])
  })
})

describe('Door: touch with the keys', () => {
  it('opens on plain contact with reach 0: a player pushed flush against its Solid touches it', () => {
    const harness = makeHarness({ keys: 1 })
    const gate = harness.door({ key: 'keys', reach: 0 })
    walkNorth(harness)
    expect(gate.alive).toBe(false)
  })

  it('opens when the player touches it holding the key, spends it and clears the way', () => {
    const harness = makeHarness({ keys: 1 })
    const gate = harness.door({ key: 'keys' })

    walkNorth(harness)
    harness.hold('up')
    harness.step(30)

    expect(gate.alive).toBe(false)
    expect(harness.game.find('Gate')).toBeUndefined()
    expect(harness.game.stats.get('keys')).toBe(0)
    expect(harness.events).toEqual([{ name: 'door-open', event: { entity: gate, by: harness.player } }])
    expect(harness.player.position.y).toBeGreaterThan(2)
  })

  it('opens while the player keeps pushing once the key arrives', () => {
    const harness = makeHarness()
    const gate = harness.door({ key: 'keys' })
    harness.hold('up')
    harness.step(60)
    expect(gate.alive).toBe(true)

    harness.game.stats.set('keys', 1)
    harness.step(1)

    expect(gate.alive).toBe(false)
    expect(harness.events.map(({ name }) => name)).toEqual(['door-locked', 'door-open'])
  })

})

describe('Door: cost, consume and who touches it', () => {
  it('asks for `cost` keys, and keeps them when consume is off', () => {
    const harness = makeHarness({ keys: 1 })
    const gate = harness.door({ key: 'keys', cost: 2, consume: false })
    walkNorth(harness)
    expect(gate.alive).toBe(true)

    harness.game.stats.set('keys', 2)
    walkNorth(harness)

    expect(gate.alive).toBe(false)
    expect(harness.game.stats.get('keys')).toBe(2)
  })

  it('opens on any touch without a key, and never for a non-player', () => {
    const harness = makeHarness()
    const gate = harness.door()
    const rock = harness.game.spawn('Rock')
    rock.position.set(0, 1.3, 0)
    rock.add(Hitbox, { width: 0.8, height: 0.8 })
    harness.player.position.set(-4, 0, 0)
    harness.step(5)
    expect(gate.alive).toBe(true)

    harness.player.position.set(0, 0, 0)
    rock.destroy()
    walkNorth(harness)

    expect(gate.alive).toBe(false)
  })
})

describe('Door: interact', () => {
  it('opens from the interact scan with a sibling Interactable, refusing without the keys, never on touch', () => {
    const harness = makeHarness()
    const gate = harness.door({ key: 'keys', trigger: 'interact' }, (entity) => {
      entity.add(Interactable, { line: 'Locked.', radius: 1.5 })
    })
    walkNorth(harness)
    expect(harness.events).toEqual([])

    harness.press('interact')
    expect(gate.alive).toBe(true)
    expect(harness.events.map(({ name }) => name)).toEqual(['door-locked'])

    harness.game.stats.set('keys', 1)
    harness.press('interact')
    expect(gate.alive).toBe(false)
    expect(harness.game.stats.get('keys')).toBe(0)
    expect(harness.events.map(({ name }) => name)).toEqual(['door-locked', 'door-open'])
  })
})

describe('Door: the open flag', () => {
  it('sets openStat when it opens', () => {
    const harness = makeHarness({ keys: 1, gateOpen: false })
    harness.door({ key: 'keys', openStat: 'gateOpen' })
    walkNorth(harness)
    expect(harness.game.stats.get('gateOpen')).toBe(true)
  })

  it('is gone on its first step, silently, when openStat is already true at spawn', () => {
    const harness = makeHarness({ keys: 1, gateOpen: true })
    const play = vi.spyOn(harness.game.audio, 'play')
    const gate = harness.door({ key: 'keys', openStat: 'gateOpen', openSound: 'creak.ogg' })
    expect(gate.alive).toBe(true)

    harness.step(1)

    expect(gate.alive).toBe(false)
    expect(harness.events).toEqual([])
    expect(play).not.toHaveBeenCalled()
    expect(harness.game.stats.get('keys')).toBe(1)
  })

  it('opens when code sets openStat later, spending no key', () => {
    const harness = makeHarness({ keys: 1, gateOpen: false })
    const gate = harness.door({ key: 'keys', openStat: 'gateOpen' })
    harness.player.position.set(-4, 0, 0)
    harness.step(5)

    harness.game.stats.set('gateOpen', true)
    harness.step(1)

    expect(gate.alive).toBe(false)
    expect(harness.events).toEqual([{ name: 'door-open', event: { entity: gate } }])
    expect(harness.game.stats.get('keys')).toBe(1)
  })
})

describe('Door: open() and sounds', () => {
  it('opens from code whatever the keys, playing openSound where it stood', () => {
    const harness = makeHarness()
    const play = vi.spyOn(harness.game.audio, 'play')
    const gate = harness.door({ key: 'keys', openSound: 'creak.ogg' })

    defined(gate.get(Door)).open()

    expect(gate.alive).toBe(false)
    expect(play).toHaveBeenCalledWith('creak.ogg', { at: { x: 0, y: 2, z: 0 } })
    expect(harness.game.stats.get('keys')).toBe(0)
  })

  it('plays lockedSound at the door when it refuses', () => {
    const harness = makeHarness()
    const play = vi.spyOn(harness.game.audio, 'play')
    const gate = harness.door({ key: 'keys', lockedSound: 'thud.ogg' })

    walkNorth(harness)

    expect(play).toHaveBeenCalledTimes(1)
    expect(play).toHaveBeenCalledWith('thud.ogg', { at: gate })
  })
})

describe('Door: authoring mistakes', () => {
  it('warns once when it has no Solid, and when trigger:"interact" has no Interactable', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const harness = makeHarness()
    const loose = harness.game.spawn('Loose')
    loose.add(Door, { trigger: 'interact' })

    harness.step(3)

    expect(warn.mock.calls.map(([message]) => String(message))).toEqual([
      '[waica] Door on "Loose" has no Solid: it blocks nothing, and nobody can touch it.',
      '[waica] Door on "Loose" has trigger:"interact" but no sibling Interactable; it will never open.',
    ])
  })
})
