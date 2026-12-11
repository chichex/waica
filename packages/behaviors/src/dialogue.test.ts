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
  Component,
  componentSpaceOf,
  Game,
  installArchetype,
  resetRegistries,
  RUNTIME_BRIDGE_SYMBOL,
  Sprite,
  StateMachine,
  type Entity,
  type RuntimeBridge,
  type RuntimeBridgeActivation,
} from '@waica/engine'
import { Dialogue, isDialogueEndEvent, type DialogueEndEvent } from './dialogue'
import { INTERACTABLE_UI, Interactable, interactWith } from './interactable'
import { IsoMotor } from './iso-motor'
import { ISO_PLAYER_ROLE, ISO_PLAYER_STATE_GRAPH } from './iso-player-states'
import { defined } from '../../engine/src/test-support'

// Issue #201: a Dialogue is a conversation of several lines on an
// Interactable. Each interact press shows the next line in the NPC's
// bubble; the press after the last line closes it.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

/** Counts the interact presses its entity received: the observable face of fireInteract. */
class Listener extends Component {
  static override componentName = 'Listener'
  presses = 0
  override onInteract(): void {
    this.presses += 1
  }
}

const LINES = ['The water sparkles.', 'But it blocks the trail.', 'Mind the orc.']

interface Talk {
  game: Game
  dialogue: Dialogue
  listener: Listener
  /** Every dialogue:end so far. */
  ends: DialogueEndEvent[]
  /** Presses interact and runs one Simulation Step. */
  interact: () => void
  /** The anchored pieces showing, as `piece: text` (the bubble's line, the prompt's key). */
  showing: () => string[]
  /** Moves the player and runs one step. */
  moveTo: (x: number, y: number) => void
}

const games: Game[] = []

/**
 * A real Game with the isometric player role (its '*' hook runs the
 * interact lookup) next to a villager carrying an Interactable, a Dialogue
 * and a Listener. `bubble: false` leaves npc-bubble and interact-prompt
 * undefined, so lines go to the npc-line screen piece.
 */
function talk(dialogue: Partial<Dialogue>, { bubble = true } = {}): Talk {
  const registered: RuntimeBridge[] = []
  const activation: RuntimeBridgeActivation = { protocolVersion: 1, register: (bridge) => registered.push(bridge), unregister: () => {} }
  Object.defineProperty(globalThis, RUNTIME_BRIDGE_SYMBOL, { configurable: true, value: activation })
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, bindings: { interact: ['KeyE'] } })
  games.push(game)
  const pieces = bubble ? ['npc-line', 'npc-bubble', 'interact-prompt'] : ['npc-line']
  for (const piece of pieces) game.ui.define(piece, defined(INTERACTABLE_UI[piece]))
  const player = game.spawn('Player')
  player.add(IsoMotor)
  player.add(StateMachine, { role: 'player', initial: ISO_PLAYER_STATE_GRAPH.initial, states: structuredClone(ISO_PLAYER_STATE_GRAPH.states) })
  player.position.set(1, 0, 0)
  const villager = game.spawn('Villager')
  villager.add(Sprite, { width: 1, height: 2, anchorY: 0 })
  villager.add<Interactable>(Interactable, { line: 'Hello!', radius: 1.5 })
  const ends: DialogueEndEvent[] = []
  game.events.on('dialogue:end', (payload) => {
    if (isDialogueEndEvent(payload)) ends.push(payload)
  })
  game.start()
  const bridge = defined(registered[0])
  return {
    game,
    dialogue: villager.add<Dialogue>(Dialogue, dialogue),
    listener: villager.add(Listener),
    ends,
    interact: () => {
      bridge.control({ operation: 'press', action: 'interact' })
      bridge.control({ operation: 'step', frames: 1 })
    },
    showing: () => bridge.inspect().ui.anchored.map(({ piece, values }) => `${piece}: ${String(values.line ?? values.key)}`),
    moveTo: (x, y) => {
      player.position.set(x, y, 0)
      bridge.control({ operation: 'step', frames: 1 })
    },
  }
}

const said = (line: string): string[] => [`npc-bubble: ${line}`]
const PROMPT = ['interact-prompt: E']

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  installArchetype({ roles: { player: ISO_PLAYER_ROLE } })
})

afterEach(() => {
  for (const game of games.splice(0)) game.dispose()
  delete (globalThis as Record<PropertyKey, unknown>)[RUNTIME_BRIDGE_SYMBOL]
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetRegistries()
})

describe('Dialogue: the component', () => {
  it('runs in 2D scenes, like Interactable, with no lines by default', () => {
    expect(componentSpaceOf(Dialogue)).toBe('2d')
    expect(authoringDefaults(Dialogue)).toEqual({ lines: [], after: 'restart' })
  })
})

describe('Dialogue: a conversation', () => {
  it('shows one line per press, ends on the last, closes on the next press and starts over', () => {
    const { interact, showing, ends, dialogue, listener, game } = talk({ lines: LINES })
    interact()
    expect(showing()).toEqual(said('The water sparkles.'))
    expect(dialogue.talking).toBe(true)
    interact()
    expect(showing()).toEqual(said('But it blocks the trail.'))
    expect(ends).toEqual([])
    interact()
    expect(showing()).toEqual(said('Mind the orc.'))
    expect(ends).toEqual([{ speaker: game.find('Villager'), player: game.find('Player') }])
    expect(dialogue.finished).toBe(1)

    interact()
    expect(showing()).toEqual(PROMPT)
    expect(dialogue.talking).toBe(false)
    interact()
    expect(showing()).toEqual(said('The water sparkles.'))
    expect(listener.presses).toBe(5)
  })
})

describe('Dialogue: after and interruptions', () => {
  it("with after: 'last', is only its last line once heard to the end", () => {
    const { interact, showing, ends } = talk({ lines: LINES, after: 'last' })
    for (let press = 0; press < 4; press += 1) interact()
    expect(showing()).toEqual(PROMPT)
    interact()
    expect(showing()).toEqual(said('Mind the orc.'))
    expect(ends).toHaveLength(2)
    interact()
    expect(showing()).toEqual(PROMPT)
  })

  it('is broken off when the player walks away, and starts over', () => {
    const { interact, showing, moveTo, dialogue, ends } = talk({ lines: LINES })
    interact()
    interact()
    moveTo(4, 0)
    expect(showing()).toEqual([])
    expect(dialogue.talking).toBe(false)
    moveTo(1, 0)
    interact()
    expect(showing()).toEqual(said('The water sparkles.'))
    expect(ends).toEqual([])
  })
})

/** Another NPC at (x, 0) that says `line`. */
function guardAt(game: Game, x: number, line = 'Halt!'): Entity {
  const guard = game.spawn('Guard')
  guard.position.set(x, 0, 0)
  guard.add<Interactable>(Interactable, { line, radius: 1.5 })
  return guard
}

describe('Dialogue: another speaker', () => {
  it('is broken off when another Interactable becomes the nearest', () => {
    const { interact, showing, moveTo, dialogue, game } = talk({ lines: LINES })
    defined(defined(game.find('Villager')).get(Interactable)).radius = 3
    guardAt(game, 2.5)
    interact()
    interact()
    moveTo(1.6, 0) // the villager is still in range, the guard is nearer
    expect(dialogue.talking).toBe(false)
    interact()
    expect(showing()).toEqual(said('Halt!'))
    moveTo(1, 0)
    interact()
    expect(showing()).toEqual(said('The water sparkles.'))
  })

  it("is broken off by interactWith on another NPC, a ClickToMove arrival's path, which says one line per call", () => {
    const { showing, dialogue, game } = talk({ lines: LINES })
    const player = defined(game.find('Player'))
    const villager = defined(game.find('Villager'))
    const guard = guardAt(game, 8)
    interactWith(game, player, villager, defined(villager.get(Interactable)))
    interactWith(game, player, villager, defined(villager.get(Interactable)))
    expect(showing()).toEqual(said('But it blocks the trail.'))
    interactWith(game, player, guard, defined(guard.get(Interactable)))
    expect(dialogue.talking).toBe(false)
    expect(showing()).toEqual(said('Halt!'))
  })
})

describe('Dialogue: dialogue:end', () => {
  it('fires once the last line is on screen, so a handler sees it and may remove the speaker', () => {
    const { interact, showing, game, listener } = talk({ lines: ['One.', 'Two.'] })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const seen: unknown[] = []
    game.events.on('dialogue:end', (payload) => {
      if (!isDialogueEndEvent(payload)) return
      seen.push(game.stats.get('npcLine'), showing(), listener.presses)
      payload.speaker.destroy()
    })
    interact()
    interact()
    expect(seen).toEqual(['Two.', said('Two.'), 2])
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('Dialogue: fallbacks', () => {
  it('warns when its entity has no Interactable before it', () => {
    const { game } = talk({ lines: LINES })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    game.spawn('Sign').add(Dialogue, { lines: ['Keep out.'] })
    expect(warn.mock.calls).toEqual([['[waica] "Sign": Dialogue needs an Interactable before it.']])
  })

  it("says the Interactable's line on every press when it has no lines", () => {
    const { interact, showing, ends } = talk({})
    interact()
    interact()
    expect(showing()).toEqual(said('Hello!'))
    expect(ends).toEqual([])
  })

  it('uses the npc-line screen piece when the project defines no bubble, and hides it to close', () => {
    const { interact, game } = talk({ lines: ['One.', 'Two.'] }, { bubble: false })
    interact()
    interact()
    expect(game.stats.get('npcLine')).toBe('Two.')
    expect(game.ui.isVisible('npc-line')).toBe(true)
    interact()
    expect(game.ui.isVisible('npc-line')).toBe(false)
  })
})

describe('isDialogueEndEvent', () => {
  it('accepts only a payload naming two entities', () => {
    const { interact, ends, game } = talk({ lines: ['Bye.'] })
    interact()
    expect(isDialogueEndEvent(ends[0])).toBe(true)
    const villager: Entity = defined(game.find('Villager'))
    const rejected: Array<[string, unknown]> = [
      ['undefined', undefined],
      ['null', null],
      ['a name', 'Villager'],
      ['no player', { speaker: villager }],
      ['a player name', { speaker: villager, player: 'Player' }],
    ]
    for (const [label, payload] of rejected) expect(isDialogueEndEvent(payload), label).toBe(false)
  })
})
