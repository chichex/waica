// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { controlPart, disposeTouchUis, frame, makeUi, placeStick, PLATFORMER, pointer, pointerIsCoarse } from './test-touch-controls'
import { TOUCH_CONTROLS_PIECE } from './touch-controls'
import { touchActionLabel } from './touch-pad'
import { fakeGamepads, fakePad, key } from './test-input-gamepad'
import { Stats } from './stats'
import { GameUi } from './ui'

const pads = fakeGamepads()

beforeEach(() => {
  pads.install()
  document.body.innerHTML = ''
  pointerIsCoarse(false)
})

afterEach(() => {
  disposeTouchUis()
  pads.uninstall()
})

describe('touch controls on a device with a mouse and keyboard (ADR 0045)', () => {
  it.each([false, true])('follows the last physical input (initial coarse pointer: %s)', (coarse) => {
    pointerIsCoarse(coarse)
    const { ui, input, host } = makeUi()
    const visible = (wanted: boolean): void => {
      frame(ui)
      expect(ui.touchControls.visible).toBe(wanted)
    }
    visible(coarse)
    pointer(host, 'pointerdown')
    visible(true)
    // A touch's compatibility mouse events (and runtime-injected inputs) do not change devices.
    host.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    host.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    input.injectAction('jump', 'press')
    input.injectLook(20, 10)
    visible(true)
    pointer(host, 'pointermove', { type: 'mouse', x: 12 })
    visible(false)
    pointer(host, 'pointerdown')
    visible(true)
    key('keydown', 'KeyQ')
    visible(false)
    pointer(host, 'pointerdown')
    visible(true)
  })

  it('ignores the mouse press on B that switches auto back to desktop input', () => {
    pointerIsCoarse(true)
    const { ui, input } = makeUi()
    frame(ui)
    pointer(controlPart(ui, 'B'), 'pointerdown', { type: 'mouse' })
    expect(input.justPressed('shoot')).toBe(false)
    frame(ui)
    expect(ui.touchControls.visible).toBe(false)
  })
})

it.each(['mouse', 'keyboard'])('shows auto controls again when an already-down finger moves after %s input', (device) => {
  pointerIsCoarse(true)
  const { ui, input, host } = makeUi()
  frame(ui)
  const stick = placeStick(ui)
  pointer(stick, 'pointerdown', { id: 7, x: 140, y: 260 })
  expect(input.held('right')).toBe(true)
  if (device === 'mouse') pointer(host, 'pointermove', { type: 'mouse', x: 12 })
  else key('keydown', 'KeyQ')
  frame(ui)
  expect(ui.touchControls.visible).toBe(false)
  pointer(stick, 'pointermove', { id: 7, x: 130, y: 260 })
  frame(ui)
  expect(ui.touchControls.visible).toBe(true)
  expect(input.held('right')).toBe(false) // Hiding still releases the old stick grip.
})

it('switches from touch for new gamepad activity, not for an idle or jittering pad', () => {
  const { ui, input, host } = makeUi()
  const pad = fakePad()
  pads.state.pads = [pad]
  const visible = (wanted: boolean): void => {
    input.pollGamepad()
    frame(ui)
    expect(ui.touchControls.visible).toBe(wanted)
  }
  pointer(host, 'pointerdown')
  visible(true)
  for (const drift of [0.2, 0.21, 0.19, 0.22]) {
    pad.axes[0] = drift
    visible(true)
  }
  pad.axes[0] = 0.4
  visible(false)
  pointer(host, 'pointerdown')
  visible(true)
  for (const tilt of [0.39, 0.41, 0.42, 0.43]) {
    pad.axes[0] = tilt
    visible(true)
  }
  pad.axes[0] = 0.45 // Small changes add up to a deliberate movement.
  visible(false)
  pointer(host, 'pointerdown')
  pad.axes[0] = 0
  visible(true)
  pad.buttons[0] = { value: 1 }
  visible(false)
  pad.buttons[0] = { value: 0 }
  pad.axes[0] = 0.241 // Just past the dead zone and the smallest push that counts.
  visible(false)
  pointer(host, 'pointerdown')
  for (const noise of [0.239, 0.241, 0.239, 0.241]) {
    pad.axes[0] = noise // A worn stick that rests there is not the player acting.
    visible(true)
  }
})

describe('the touch controls mode', () => {
  it("obeys 'always' and 'never', and a mode set while the game runs on the next frame", () => {
    pointerIsCoarse(true)
    const { ui } = makeUi(PLATFORMER, 'never')
    frame(ui)
    expect(ui.touchControls.visible).toBe(false)
    ui.touchControls.mode = 'always'
    expect(ui.touchControls.visible).toBe(false)
    frame(ui)
    expect(ui.touchControls.visible).toBe(true)
    ui.touchControls.mode = 'never'
    frame(ui)
    expect(ui.touchControls.visible).toBe(false)
    expect(ui.isVisible(TOUCH_CONTROLS_PIECE)).toBe(false)
  })

  it('never shows them when no Action binds a Touch: code, or with no Input', () => {
    const { ui } = makeUi({ jump: ['Space', 'Gamepad:A'] }, 'always')
    frame(ui)
    expect(ui.touchControls.visible).toBe(false)
    expect(ui.has(TOUCH_CONTROLS_PIECE)).toBe(false)
    const bare = new GameUi(new Stats(), () => document.body, { touchControls: 'always' })
    frame(bare)
    expect(bare.touchControls.visible).toBe(false)
    bare.dispose()
  })

  it('warns of an unknown mode and keeps the one it had', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { ui } = makeUi(PLATFORMER, 'always')
    Reflect.set(ui.touchControls, 'mode', 'sometimes')
    expect(ui.touchControls.mode).toBe('always')
    expect(warn).toHaveBeenCalledWith(`[waica] touchControls must be 'auto', 'always' or 'never'; got "sometimes".`)
  })
})

describe('the touch-controls piece', () => {
  it("mounts the engine's default piece, showing only the bound controls, each button labelled by its Action", () => {
    const { ui } = makeUi(PLATFORMER, 'always')
    frame(ui)
    expect(controlPart(ui, 'stick').style.display).toBe('')
    expect(controlPart(ui, 'A').textContent).toBe('Jump')
    expect(controlPart(ui, 'B').textContent).toBe('Shoot')
    expect(controlPart(ui, 'X').style.display).toBe('none')
    expect(controlPart(ui, 'Y').style.display).toBe('none')
  })

  it('hides the stick when no Action binds one of its halves', () => {
    const { ui } = makeUi({ jump: ['Touch:A'] }, 'always')
    frame(ui)
    expect(controlPart(ui, 'stick').style.display).toBe('none')
    expect(controlPart(ui, 'A').style.display).toBe('')
  })

  it("uses the project's own touch-controls piece when it defines one", () => {
    const { ui, input } = makeUi({ jump: ['Touch:A'] }, 'always')
    ui.define(TOUCH_CONTROLS_PIECE, '<button data-touch="A">⤒</button>')
    frame(ui)
    const own = controlPart(ui, 'A')
    expect(own.tagName).toBe('BUTTON')
    expect(own.textContent).toBe('⤒')
    pointer(own, 'pointerdown')
    expect(input.held('jump')).toBe(true)
  })

  it('names an Action for its button as a player reads it', () => {
    expect(touchActionLabel('jump')).toBe('Jump')
    expect(touchActionLabel('look_left')).toBe('Look left')
    expect(touchActionLabel('lookLeft')).toBe('Look left')
    expect(touchActionLabel('drop-through')).toBe('Drop through')
  })
})

describe('the stick presses Actions', () => {
  it('moves the bound Actions by how far the thumb pushes the stick, and lets go when it lifts', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    const stick = placeStick(ui)
    pointer(stick, 'pointerdown', { x: 140, y: 260 })
    expect(input.held('right')).toBe(true)
    expect(input.value('right')).toBeCloseTo(1)
    expect(controlPart(ui, 'knob').style.transform).toBe('translate(60px, 0px)')
    pointer(window, 'pointermove', { x: 44, y: 260 })
    // 36 px of 60 to the left: 0.6 of the travel, past the 0.2 dead zone.
    expect(input.value('left')).toBeCloseTo(0.5)
    expect(input.value('right')).toBe(0)
    pointer(window, 'pointerup', { x: 44, y: 260 })
    expect(input.heldActions()).toEqual([])
    expect(controlPart(ui, 'knob').style.transform).toBe('')
  })

  it('ignores a second pointer on a held stick, and a pointer that went down elsewhere', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    const stick = placeStick(ui)
    pointer(window, 'pointerdown', { id: 7, x: 140, y: 260 })
    pointer(window, 'pointermove', { id: 7, x: 140, y: 260 })
    expect(input.heldActions()).toEqual([])
    pointer(stick, 'pointerdown', { id: 1, x: 140, y: 260 })
    pointer(stick, 'pointerdown', { id: 2, x: 20, y: 260 })
    expect(input.heldActions()).toEqual(['right'])
    pointer(window, 'pointerup', { id: 2 })
    expect(input.heldActions()).toEqual(['right'])
  })
})

describe('the buttons press Actions', () => {
  it('presses a button as a key: held while down, and a tap between two steps is still a press', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    const a = controlPart(ui, 'A')
    pointer(a, 'pointerdown')
    expect([input.held('jump'), input.justPressed('jump')]).toEqual([true, true])
    expect(a.hasAttribute('data-held')).toBe(true)
    input.endFrame()
    expect([input.held('jump'), input.justPressed('jump')]).toEqual([true, false])
    pointer(window, 'pointerup')
    expect(input.held('jump')).toBe(false)
    expect(a.hasAttribute('data-held')).toBe(false)
    input.endFrame()
    pointer(a, 'pointerdown', { id: 2 })
    pointer(window, 'pointerup', { id: 2 })
    expect(input.justPressed('jump')).toBe(true)
  })

})

describe('more than one finger (multi-touch)', () => {
  it('follows each pointer on its own control: the stick and two buttons at once', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    pointer(placeStick(ui), 'pointerdown', { id: 1, x: 140, y: 260 })
    pointer(controlPart(ui, 'A'), 'pointerdown', { id: 2 })
    pointer(controlPart(ui, 'B'), 'pointerdown', { id: 3 })
    expect(input.heldActions()).toEqual(['jump', 'right', 'shoot'])
    pointer(window, 'pointermove', { id: 2, x: 0, y: 0 })
    expect(input.held('right')).toBe(true)
    pointer(window, 'pointerup', { id: 2 })
    expect(input.heldActions()).toEqual(['right', 'shoot'])
    pointer(window, 'pointercancel', { id: 1 })
    expect(input.heldActions()).toEqual(['shoot'])
  })

  it('holds a button while any pointer that went down on it is still down', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    const a = controlPart(ui, 'A')
    pointer(a, 'pointerdown', { id: 1 })
    pointer(a, 'pointerdown', { id: 2 })
    pointer(window, 'pointerup', { id: 1 })
    expect(input.held('jump')).toBe(true)
    pointer(window, 'pointerup', { id: 2 })
    expect(input.held('jump')).toBe(false)
  })

})

describe('the controls in the page', () => {
  it('lets go of everything held when the controls hide', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    pointer(placeStick(ui), 'pointerdown', { id: 1, x: 140, y: 260 })
    pointer(controlPart(ui, 'A'), 'pointerdown', { id: 2 })
    ui.touchControls.mode = 'never'
    frame(ui)
    expect(input.heldActions()).toEqual([])
    expect(controlPart(ui, 'A').hasAttribute('data-held')).toBe(false)
  })

  it('works with a mouse too, for a game that shows them on a desktop', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    pointer(controlPart(ui, 'A'), 'pointerdown', { type: 'mouse' })
    expect(input.held('jump')).toBe(true)
  })

  it('presses nothing once the UI layer is disposed', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    const a = controlPart(ui, 'A')
    ui.dispose()
    pointer(a, 'pointerdown')
    expect(input.held('jump')).toBe(false)
  })

  it('keeps the browser menu off the controls', () => {
    const { ui } = makeUi(PLATFORMER, 'always')
    frame(ui)
    const event = new MouseEvent('contextmenu', { cancelable: true, bubbles: true })
    controlPart(ui, 'A').dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })
})
