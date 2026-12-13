// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { FakeAudioBackend } from './audio/test-helpers'
import { Component } from './component'
import { frameMs } from './fixed-step-test-support'
import { Game } from './game'
import type { GameOptions } from './game-options'
import { lastFakeRenderer, resetFakeRendering } from './test-renderer'
import { defined } from './test-support'
import { TOUCH_CONTROLS_PIECE } from './touch-controls'

const games: Game[] = []

class JumpProbe extends Component {
  log: string[] = []

  override onUpdate(): void {
    if (this.game.input.justPressed('jump')) this.log.push('jump')
  }
}

function makeGame(options: Partial<GameOptions> = {}): { game: Game; canvas: HTMLCanvasElement; frame: () => void } {
  const host = document.createElement('div')
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  host.append(canvas)
  document.body.append(host)
  const game = new Game({ canvas, bindings: { jump: ['Space', 'Touch:A'] }, ...options })
  games.push(game)
  game.start()
  const loop = defined(lastFakeRenderer().loop)
  let frames = 0
  loop(0)
  return { game, canvas, frame: () => loop(frameMs(60) * ++frames) }
}

function tap(target: EventTarget, pointerType = 'touch'): void {
  for (const kind of ['pointerdown', 'pointerup']) {
    target.dispatchEvent(new PointerEvent(kind, { pointerId: 4, button: 0, pointerType, bubbles: true, composed: true }))
  }
}

function buttonA(game: Game): HTMLElement {
  return defined(game.ui.element(TOUCH_CONTROLS_PIECE)?.querySelector<HTMLElement>('[data-touch="A"]'))
}

beforeEach(() => {
  resetFakeRendering()
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  })
})

afterEach(() => {
  for (const game of games.splice(0)) game.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shows the controls from GameOptions.touchControls and hands a tap on A to the next Simulation Step (ADR 0045)', () => {
  const { game, frame } = makeGame({ touchControls: 'always' })
  const probe = game.spawn('Probe').add(JumpProbe)
  expect(game.ui.touchControls.mode).toBe('always')
  expect(game.ui.touchControls.visible).toBe(true)
  tap(buttonA(game))
  frame()
  frame()
  expect(probe.log).toEqual(['jump'])
})

it("keeps the controls hidden on a desktop in 'auto', and while the game does not simulate", () => {
  const { game, frame } = makeGame()
  expect(game.ui.touchControls.visible).toBe(false)
  game.ui.touchControls.mode = 'always'
  game.simulate = false
  frame()
  expect(game.ui.touchControls.visible).toBe(true)
  // The overlay the piece sits in hides while the game does not simulate (the editor's edit mode, a pause).
  const shadow = defined(game.ui.element(TOUCH_CONTROLS_PIECE)).getRootNode()
  if (!(shadow instanceof ShadowRoot)) throw new Error('a piece lives in its own shadow root')
  expect(defined(shadow.host.parentElement).style.display).toBe('none')
})

it('never turns a press on a control into a Pointer click, while a tap on the game view still is one', () => {
  const { game, canvas } = makeGame({ touchControls: 'always' })
  tap(buttonA(game))
  expect(game.pointer.takePending()).toBeNull()
  canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 320, clientY: 180, button: 0, pointerType: 'touch', bubbles: true }))
  expect(game.pointer.takePending()).not.toBeNull()
})

it('starts the audio from a touch on a control, once the finger lifts', () => {
  const backend = new FakeAudioBackend()
  const { game } = makeGame({ touchControls: 'always', audio: backend })
  const a = buttonA(game)
  a.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 4, button: 0, pointerType: 'touch', bubbles: true, composed: true }))
  expect(backend.resumeCalls).toBe(0)
  a.dispatchEvent(new PointerEvent('pointerup', { pointerId: 4, button: 0, pointerType: 'touch', bubbles: true, composed: true }))
  expect(backend.resumeCalls).toBe(1)
})
