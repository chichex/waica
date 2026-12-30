// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { lastFakeRenderer, resetFakeRendering } from './test-renderer'
import { Component } from './component'
import { frameMs } from './fixed-step-test-support'
import { Game } from './game'
import type { GameOptions } from './game-options'
import type { GamepadLike } from './gamepad'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

/** Records, per Simulation Step, what behaviors read from the jump Action. */
class JumpProbe extends Component {
  static override componentName = 'JumpProbe'
  log!: string[]
  override onUpdate(): void {
    this.log.push(`update held=${String(this.game.input.held('jump'))}`)
  }
}

const pad = {
  index: 0,
  id: 'pad-0',
  mapping: 'standard',
  connected: true,
  axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ value: 0 })),
} satisfies GamepadLike

let log: string[] = []
const games: Game[] = []

function makeGame(options: Partial<GameOptions> = {}): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({
    canvas,
    bindings: { jump: ['Gamepad:A'], right: ['Gamepad:LeftStickRight'] },
    ...options,
  })
  game.spawn('Subject').add(JumpProbe, { log })
  games.push(game)
  return game
}

function tick(time: number): void {
  const loop = lastFakeRenderer().loop
  if (!loop) throw new Error('Game.start() did not install a frame callback')
  loop(time)
}

beforeEach(() => {
  resetFakeRendering()
  log = []
  pad.buttons[0] = { value: 0 }
  pad.axes[0] = 0
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => {
      log.push('poll')
      return [pad]
    },
  })
})

afterEach(() => {
  for (const game of games.splice(0)) game.dispose()
  Reflect.deleteProperty(navigator, 'getGamepads')
  vi.unstubAllGlobals()
})

describe('Game polls the pad before each Simulation Step (issue #75 CA-6)', () => {
  it('reads the pad before component updates, so that step sees its state', () => {
    const game = makeGame()
    game.start()
    pad.buttons[0] = { value: 1 }

    tick(0)
    tick(frameMs(60))
    tick(2 * frameMs(60))

    // The first frame only seeds the clock: it runs no step, and reads the pad all the same.
    expect(log).toEqual(['poll', 'poll', 'update held=true', 'poll', 'update held=true'])
  })

  it('does not read the pad while the Game is not simulating', () => {
    const game = makeGame()
    game.simulate = false
    game.start()
    pad.buttons[0] = { value: 1 }

    tick(0)
    tick(frameMs(60))
    tick(5 * frameMs(60))

    expect(log).toEqual([])
    expect(game.input.held('jump')).toBe(false)
  })

  it('does not read the pad before the first frame', () => {
    makeGame().start()
    expect(log).toEqual([])
  })
})

describe('Game reads the pad in a frame with no step (issue #412)', () => {
  it('keeps a tap that starts and ends between two steps as the press of the next one', () => {
    const game = makeGame()
    const pressed: boolean[] = []
    game.onUpdate(() => pressed.push(game.input.justPressed('jump')))
    game.time.scale = 0.05
    game.start()

    tick(0)
    pad.buttons[0] = { value: 1 }
    tick(frameMs(60))
    pad.buttons[0] = { value: 0 }
    // One step takes 20 frames, or 21 with the rounding: two of them fit here.
    for (let frame = 2; frame <= 45; frame += 1) tick(frame * frameMs(60))

    expect(pressed).toEqual([true, false])
  })
})

describe('GameOptions.gamepadDeadZone (issue #75 CA-4)', () => {
  it('overrides the default dead zone of game.input', () => {
    const game = makeGame({ gamepadDeadZone: 0 })
    game.start()
    pad.axes[0] = 0.3

    tick(0)
    tick(frameMs(60))

    expect(game.input.value('right')).toBeCloseTo(0.3)
  })
})
