// @vitest-environment happy-dom
// What the player did while a `game.loadSceneCompiled()` scene could not be seen never reaches it (ADR 0089).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { frameMs } from './fixed-step-test-support.js'
import type { Game } from './game.js'
import { scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeGamepads, fakePad, key } from './test-input-gamepad.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { CAVE, gameInCave, REGISTRY } from './test-scene-compile.js'
import { pointer } from './test-touch-controls.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

const pads = fakeGamepads()
beforeEach(() => pads.install())
afterEach(() => pads.uninstall())

/** An orbit camera, which a finger turns, under a Sun, whose map is the last draw of the wait. */
const LEVEL = scene3d([{ name: 'Player' }, { name: 'Sun', components: [{ type: 'Sun' }] }], {}, {
  kind: 'perspective', follow: 'Player', yaw: 0, pitch: 20, distance: 6, lookHeight: 1.2, sensitivity: 0.5, invertY: true,
})
// A `Touch:` code is what turns the touch controls, and with them the look of a finger, on.
const BINDINGS = { jump: ['Space', 'Gamepad:A', 'Touch:A'], fire: ['Mouse:Left'] }
const MIDDLE = { id: 42, x: 320, y: 180 }

async function inCave(): Promise<{ game: Game; canvas: HTMLCanvasElement }> {
  const { game } = await gameInCave({ yard: LEVEL, cave: CAVE }, REGISTRY, { bindings: BINDINGS })
  return { game, canvas: lastFakeRenderer().domElement }
}

/** Starts the loop; what it returns draws the next frame, of one Simulation Step. */
function started(game: Game): () => void {
  game.start()
  const loop = defined(lastFakeRenderer().loop)
  let frames = 0
  loop(0)
  return () => loop(frameMs(60) * ++frames)
}

/** A click, a key that goes down and up, and a notch of the wheel. */
function deliver(canvas: HTMLCanvasElement): void {
  pointer(canvas, 'pointerdown', { ...MIDDLE, type: 'mouse' })
  pointer(canvas, 'pointerup', { ...MIDDLE, type: 'mouse' })
  key('keydown', 'Space')
  key('keyup', 'Space')
  canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }))
}

/** A touch event of the one finger: it carries its own contact ID, apart from the pointer events of the same finger. */
function touch(target: EventTarget, kind: 'start' | 'move' | 'end', { id, x, y } = MIDDLE): void {
  const event = new Event(`touch${kind}`, { bubbles: true, composed: true, cancelable: true })
  Object.defineProperty(event, 'changedTouches', { value: [{ identifier: id, clientX: x, clientY: y }] })
  target.dispatchEvent(event)
}

function putFinger(canvas: HTMLCanvasElement): void {
  pointer(canvas, 'pointerdown', { ...MIDDLE, id: 142 })
  touch(canvas, 'start')
}

it.each([
  { when: 'with the game running', running: true },
  { when: 'awaited before game.start()', running: false },
])('drops the click, the key and the wheel delivered after the last block of the wait, $when', async ({ running }) => {
  const { game, canvas } = await inCave()
  const early = running ? started(game) : null
  // Queued by a draw of the wait, so that the browser delivers it once that block is over.
  let delivered = 0
  const deliverLate = (): void => {
    deliver(canvas)
    delivered++
  }
  fakeRendering.onRender = () => {
    if (lastFakeRenderer().renderTarget !== null) setTimeout(deliverLate, 0)
  }
  await expect(game.loadSceneCompiled('yard')).resolves.toBe(true)
  expect(delivered).toBeGreaterThan(0)
  fakeRendering.onRender = null
  const seen: unknown[][] = []
  game.onUpdate(() => seen.push([game.input.justPressed('jump'), game.input.wheelDelta(), game.pointer.takePending() !== null]))
  const frame = early ?? started(game)

  frame()
  // The same, with the scene on screen.
  deliver(canvas)
  frame()

  expect(seen).toEqual([[false, 0, false], [true, 100, true]])
  game.dispose()
})

it('counts a key and a button still held as held, not as just pressed, with no click as the button lifts', async () => {
  const { game, canvas } = await inCave()
  const frame = started(game)
  const shown = game.loadSceneCompiled('yard')
  key('keydown', 'Space')
  pointer(canvas, 'pointerdown', { ...MIDDLE, type: 'mouse' })
  await shown
  const seen: unknown[][] = []
  const { input } = game
  game.onUpdate(() => seen.push([
    input.held('jump'), input.justPressed('jump'), input.held('fire'), input.justPressed('fire'), game.pointer.takePending(),
  ]))

  frame()
  pointer(canvas, 'pointerup', { ...MIDDLE, type: 'mouse' })
  key('keyup', 'Space')
  frame()
  key('keydown', 'Space')
  frame()

  expect(seen).toEqual([
    [true, false, true, false, null],
    [false, false, false, false, null],
    [true, true, false, false, null],
  ])
  game.dispose()
})

it('drops the press of a pad made in the wait, which is still held', async () => {
  const pad = fakePad()
  pads.state.pads = [pad]
  const { game } = await inCave()
  const frame = started(game)
  const shown = game.loadSceneCompiled('yard')
  pad.buttons[0] = { value: 1 }
  await shown
  const seen: unknown[][] = []
  game.onUpdate(() => seen.push([game.input.held('jump'), game.input.justPressed('jump')]))

  frame()

  expect(seen).toEqual([[true, false]])
  game.dispose()
})

it('drops the drag of a finger made in the wait, and the finger goes on looking', async () => {
  const { game, canvas } = await inCave()
  const frame = started(game)
  const shown = game.loadSceneCompiled('yard')
  putFinger(canvas)
  touch(canvas, 'move', { ...MIDDLE, x: 360 })
  await shown
  const seen: unknown[] = []
  game.onUpdate(() => seen.push(game.input.mouseMovement()))

  frame()

  expect(seen).toEqual([{ x: 0, y: 0 }])
  expect(game.cameraYaw).toBe(0)
  touch(canvas, 'move', { ...MIDDLE, x: 400 })
  frame()
  expect(game.cameraYaw).not.toBe(0)
  game.dispose()
})

it('gives no click as a finger put down in the wait lifts, and does for the next tap', async () => {
  const { game, canvas } = await inCave()
  started(game)
  const shown = game.loadSceneCompiled('yard')
  putFinger(canvas)
  await shown

  touch(canvas, 'end')

  expect(game.pointer.takePending()).toBeNull()
  putFinger(canvas)
  touch(canvas, 'end')
  expect(game.pointer.takePending()).not.toBeNull()
  game.dispose()
})

it('lets a finger put down in the wait turn the camera once the scene shows', async () => {
  const { game, canvas } = await inCave()
  const frame = started(game)
  const shown = game.loadSceneCompiled('yard')
  putFinger(canvas)
  await shown

  touch(canvas, 'move', { ...MIDDLE, x: 360 })
  frame()
  touch(canvas, 'end', { ...MIDDLE, x: 360 })

  expect(game.cameraYaw).not.toBe(0)
  expect(game.pointer.takePending()).toBeNull()
  game.dispose()
})
