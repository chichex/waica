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
import { loadScene } from './scene'
import { registryOf, scene3d } from './test-game-3d'
import { fakeGamepads, fakePad } from './test-input-gamepad'
import { controlPart, placeStick, pointer, pointerIsCoarse } from './test-touch-controls'
import { lastFakeRenderer, resetFakeRendering } from './test-renderer'
import { defined } from './test-support'
import { TOUCH_CONTROLS_PIECE } from './touch-controls'

const games: Game[] = []
const pads = fakeGamepads()
const ORBIT = scene3d([{ name: 'Player', position: [0, 0, 0] }], {}, {
  kind: 'perspective', follow: 'Player', yaw: 0, pitch: 20, distance: 6, lookHeight: 1.2, sensitivity: 0.5, invertY: true,
})
const BINDINGS = { right: ['Touch:StickRight'], jump: ['Touch:A'], attack: ['Touch:X'], dodge: ['Touch:B'] }
const START = { id: 42, x: 320, y: 180 }
const MOVE = { ...START, x: 360, y: 200 }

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

function useOrbit(game: Game): void {
  loadScene(game, ORBIT, registryOf({}))
}

function orbitGame(options: Partial<GameOptions> = {}): ReturnType<typeof makeGame> {
  const run = makeGame({ bindings: BINDINGS, ...options })
  useOrbit(run.game)
  return run
}

/** Touch events carry a native contact ID, separate from the pointer events for the same finger. */
function touch(target: EventTarget, kind: string, { id, x, y } = START): Event {
  const event = new Event(`touch${kind}`, { bubbles: true, composed: true, cancelable: true })
  Object.defineProperty(event, 'changedTouches', { value: [{ identifier: id, clientX: x, clientY: y }] })
  target.dispatchEvent(event)
  return event
}

function startTouch(target: EventTarget, point = START): void {
  pointer(target, 'pointerdown', { ...point, id: point.id + 100 })
  touch(target, 'start', point)
}

beforeEach(() => {
  pads.install()
  pointerIsCoarse(false)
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
  pads.uninstall()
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
  startTouch(canvas)
  expect(game.pointer.takePending()).not.toBeNull()
  expect(touch(canvas, 'move', MOVE).defaultPrevented).toBe(false)
  touch(canvas, 'end', MOVE)
  expect(game.pointer.takePending()).toBeNull()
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

it('turns once with the mouse sensitivity and invertY on the first free drag, without picking or scrolling', () => {
  const { game, canvas, frame } = orbitGame()
  expect(game.ui.touchControls.visible).toBe(false)
  startTouch(canvas)
  frame()
  expect(game.pointer.takePending()).toBeNull()
  expect(game.ui.touchControls.visible).toBe(true)
  expect(touch(canvas, 'move', { ...START, x: START.x + 1 }).defaultPrevented).toBe(true)
  expect(touch(canvas, 'move', MOVE).defaultPrevented).toBe(true)
  touch(canvas, 'end', MOVE)
  frame()
  expect(game.cameraYaw).toBe(20)
  expect(game.camera.position.y).toBeCloseTo(1.2 + 6 * Math.sin(Math.PI / 18))
  expect(game.pointer.takePending()).toBeNull()
  frame()
  expect(game.cameraYaw).toBe(20)
})

it('picks on a free tap only after it ends, and still picks immediately with the mouse', () => {
  const { game, canvas } = orbitGame({ touchControls: 'always' })
  startTouch(canvas)
  expect(game.pointer.takePending()).toBeNull()
  touch(canvas, 'end')
  expect(game.pointer.takePending()).not.toBeNull()
  pointer(canvas, 'pointerdown', { ...START, type: 'mouse' })
  expect(game.pointer.takePending()).not.toBeNull()
})

it('turns from a custom pad background but never from a descendant of its button', () => {
  const { game, frame } = orbitGame({ touchControls: 'always' })
  game.ui.define(TOUCH_CONTROLS_PIECE, '<div id="background"><button data-touch="X"><span>Attack</span></button></div>')
  frame()
  const background = defined(game.ui.element(TOUCH_CONTROLS_PIECE)?.querySelector('#background'))
  const child = defined(background.querySelector('span'))
  startTouch(child)
  expect(game.input.held('attack')).toBe(true)
  touch(child, 'move', MOVE)
  touch(child, 'end', MOVE)
  pointer(child, 'pointerup', { id: START.id + 100 })
  frame()
  expect(game.cameraYaw).toBe(0)
  startTouch(background)
  touch(background, 'move', MOVE)
  frame()
  expect(game.cameraYaw).toBe(20)
  expect(game.pointer.takePending()).toBeNull()
})

it('keeps the stick held while a second finger drags or presses a button', () => {
  const { game, canvas, frame } = orbitGame({ touchControls: 'always' })
  const stick = placeStick(game.ui)
  const thumb = { id: 1, x: 140, y: 260 }
  startTouch(stick, thumb)
  touch(stick, 'move', { ...thumb, x: 260 })
  frame()
  expect(game.cameraYaw).toBe(0)
  startTouch(canvas)
  touch(canvas, 'move', MOVE)
  touch(canvas, 'end', MOVE)
  frame()
  expect(game.cameraYaw).toBe(20)
  expect(game.input.held('right')).toBe(true)
  startTouch(controlPart(game.ui, 'B'))
  expect(game.input.heldActions()).toEqual(['dodge', 'right'])
})

it.each([['A', 'jump'], ['X', 'attack'], ['B', 'dodge']])('%s presses the bound %s Action', (button, action) => {
  const { game } = orbitGame({ touchControls: 'always' })
  tap(controlPart(game.ui, button))
  expect(game.input.justPressed(action)).toBe(true)
})

it('does not show a roll button in a project without roll', () => {
  const { game } = orbitGame({ touchControls: 'always', bindings: { jump: BINDINGS.jump, attack: BINDINGS.attack } })
  expect(controlPart(game.ui, 'B').style.display).toBe('none')
})

it.each([
  { touchControls: 'never' as const },
  { bindings: { jump: ['Space'] } },
])('leaves orbital picking and native gestures alone when touch look is not enabled (%j)', (options) => {
  const { game, canvas, frame } = orbitGame(options)
  startTouch(canvas)
  expect(game.pointer.takePending()).not.toBeNull()
  expect(touch(canvas, 'move', MOVE).defaultPrevented).toBe(false)
  touch(canvas, 'end', MOVE)
  frame()
  expect(game.cameraYaw).toBe(0)
})

it.each([
  { cause: 'browser cancel', cancel: (_game: Game, canvas: HTMLCanvasElement) => touch(canvas, 'cancel', MOVE) },
  { cause: 'input release', cancel: (game: Game) => game.input.releaseAll() },
  { cause: 'hidden pad', cancel: (game: Game) => game.ui.hide(TOUCH_CONTROLS_PIECE) },
  { cause: 'scene swap', cancel: (game: Game) => useOrbit(game) },
  { cause: 'pause', cancel: (game: Game) => { game.simulate = false } },
  { cause: 'stop and restart', cancel: (game: Game) => { game.stop(); game.start() } },
])('drops unread movement and requires a fresh contact after $cause', ({ cancel }) => {
  const { game, canvas, frame } = orbitGame({ touchControls: 'always' })
  startTouch(canvas)
  touch(canvas, 'move', MOVE)
  cancel(game, canvas)
  frame()
  game.simulate = true
  touch(canvas, 'move', { ...MOVE, x: 400 })
  touch(canvas, 'end', MOVE)
  frame()
  expect(game.cameraYaw).toBe(0)
  expect(game.pointer.takePending()).toBeNull()
  startTouch(canvas, { ...START, id: 12 })
  touch(canvas, 'move', { ...MOVE, id: 12 })
  frame()
  expect(game.cameraYaw).toBe(20)
})

it('drops only touch look when the gamepad becomes active before auto has shown the pad', () => {
  const pad = fakePad()
  pads.state.pads = [pad]
  const { game, canvas, frame } = orbitGame()
  startTouch(canvas)
  touch(canvas, 'move', MOVE)
  game.input.injectLook(20, 0)
  pad.axes[0] = 0.4
  frame()
  expect(game.ui.touchControls.visible).toBe(false)
  expect(game.cameraYaw).toBe(10)
  touch(canvas, 'move', { ...MOVE, x: 400 })
  frame()
  expect(game.cameraYaw).toBe(10)
})

it('listens to touch moves on the window only while a finger looks', () => {
  const add = vi.spyOn(window, 'addEventListener')
  const remove = vi.spyOn(window, 'removeEventListener')
  const moves = (spy: typeof add | typeof remove): number => spy.mock.calls.filter(([kind]) => kind === 'touchmove').length
  const { canvas } = orbitGame()

  // Not passive: it would make every scroll of a page that holds a game wait for it.
  expect(moves(add)).toBe(0)
  startTouch(canvas)
  expect(add.mock.calls.filter(([kind]) => kind === 'touchmove').map(([, , options]) => options)).toEqual([{ capture: true, passive: false }])
  expect(touch(canvas, 'move', MOVE).defaultPrevented).toBe(true)
  expect(moves(remove)).toBe(0)
  touch(canvas, 'end', MOVE)
  expect(moves(remove)).toBe(1)
  expect(touch(canvas, 'move', START).defaultPrevented).toBe(false)
})
