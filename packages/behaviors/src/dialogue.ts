import { Component, Entity, type ComponentSpace } from '@waica/engine'
import { Interactable } from './interactable.js'

/** What a conversation does once the player has heard it all. */
export type DialogueAfter = 'restart' | 'last'

/** What `dialogue:end` carries on `game.events`. */
export interface DialogueEndEvent {
  /** The entity whose Dialogue ended. */
  speaker: Entity
  /** Who heard it. */
  player: Entity
}

/** Whether a `dialogue:end` payload really carries a speaker and a player: `game.events` hands handlers `unknown`. */
export function isDialogueEndEvent(payload: unknown): payload is DialogueEndEvent {
  if (typeof payload !== 'object' || payload === null) return false
  return Reflect.get(payload, 'speaker') instanceof Entity && Reflect.get(payload, 'player') instanceof Entity
}

/**
 * A conversation of several lines (issue #201), on an entity that has an
 * `Interactable`: each interact press shows the next line in its speech
 * bubble, and the press after the last line closes it. With no lines the
 * `Interactable`'s own line is said, as before.
 *
 * Hearing the last line ends the conversation: once that line is on
 * screen, it emits `dialogue:end`. Then the next one starts over
 * (`after: 'restart'`) or is just the last line again (`after: 'last'`).
 * Walking away mid-conversation breaks it off, and it starts over next
 * time.
 */
export class Dialogue extends Component {
  static override componentName = 'Dialogue'
  static override space: ComponentSpace = '2d'
  static override params = {
    lines: { label: 'Lines', kind: 'string-list' as const },
    after: { label: 'After the last line', options: ['restart', 'last'] },
  }
  static override transient = ['index', 'heard']

  /** What it says, one line per interact press. */
  lines: string[] = []
  /** What the next conversation is once this one has been heard to the end. */
  after: DialogueAfter = 'restart'

  /** The line the next press shows; `lines.length` once the last line is showing. */
  private index = 0
  /** How many times the player heard it to the end. */
  private heard = 0

  /** How many times the player heard it to the end. */
  get finished(): number {
    return this.heard
  }

  /** Whether a conversation is under way: a line is showing and more are to come, or the last one is. */
  get talking(): boolean {
    return this.index > this.start()
  }

  /** Whether the line showing is the last one: the press that showed it heard the conversation to the end. */
  get onLastLine(): boolean {
    return this.lines.length > 0 && this.index === this.lines.length
  }

  override onReady(): void {
    if (!this.entity.has(Interactable)) {
      console.warn(`[waica] "${this.entity.name}": Dialogue needs an Interactable before it.`)
    }
  }

  /**
   * The line an interact press shows, moving the conversation on, or null
   * when the press closes it: the last line was showing.
   */
  advance(): string | null {
    if (this.index >= this.lines.length) {
      this.index = this.start()
      return null
    }
    const line = this.lines[this.index] ?? ''
    this.index += 1
    return line
  }

  /** Breaks off the conversation: the player walked away. The next press starts it over. */
  interrupt(): void {
    this.index = this.start()
  }

  /**
   * Ends the conversation `player` heard to the end: counts it in
   * `finished` and emits `dialogue:end`. `interactWith` calls it once the
   * last line is on screen, so a handler that removes the speaker or
   * swaps the scene cannot hide that line.
   */
  end(player: Entity): void {
    this.heard += 1
    const event: DialogueEndEvent = { speaker: this.entity, player }
    this.game.events.emit('dialogue:end', event)
  }

  /** Where a conversation starts: the top, or the last line once it was heard with `after: 'last'`. */
  private start(): number {
    return this.after === 'last' && this.heard > 0 ? Math.max(0, this.lines.length - 1) : 0
  }
}
