// @vitest-environment happy-dom
// The touch controls keep a working piece through scene swaps, a project's
// own piece defined late and a page that loses focus (review of #327, ADR 0045).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeGamepads, fakePad, key } from './test-input-gamepad'
import { controlPart, disposeTouchUis, frame, makeUi, placeStick, PLATFORMER, pointer, pointerIsCoarse } from './test-touch-controls'
import { TOUCH_CONTROLS_PIECE } from './touch-controls'

beforeEach(() => {
  document.body.innerHTML = ''
  pointerIsCoarse(false)
})

afterEach(() => {
  disposeTouchUis()
  vi.restoreAllMocks()
})

describe('the controls keep a working piece', () => {
  it('come back after a scene that listed their piece in its ui unloads', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    // The project's own piece, which a scene's `ui` list shows scene-scoped, as loadScene does.
    ui.define(TOUCH_CONTROLS_PIECE, '<button data-touch="A">A</button>')
    ui.show(TOUCH_CONTROLS_PIECE, { scope: 'scene' })
    frame(ui)
    ui.unloadScene()
    frame(ui)
    expect(ui.isVisible(TOUCH_CONTROLS_PIECE)).toBe(true)
    pointer(controlPart(ui, 'A'), 'pointerdown')
    expect(input.held('jump')).toBe(true)
    // Shown again by the controls themselves, the piece outlives the next scene.
    ui.unloadScene()
    expect(ui.isVisible(TOUCH_CONTROLS_PIECE)).toBe(true)
  })

  it("take the project's piece defined after they first showed, letting go of the default's presses", () => {
    const { ui, input } = makeUi({ jump: ['Touch:A'] }, 'always')
    // The game started before its first scene loaded: the default piece shows.
    frame(ui)
    pointer(controlPart(ui, 'A'), 'pointerdown', { id: 1 })
    expect(input.held('jump')).toBe(true)
    // loadScene defines the project's catalog.
    ui.define(TOUCH_CONTROLS_PIECE, '<button data-touch="A">⤒</button>')
    frame(ui)
    expect(input.held('jump')).toBe(false)
    const own = controlPart(ui, 'A')
    expect(own.tagName).toBe('BUTTON')
    pointer(own, 'pointerdown', { id: 2 })
    expect(input.held('jump')).toBe(true)
  })

  it('keep their mounted piece when a scene defines the same catalog again', () => {
    const { ui } = makeUi({ jump: ['Touch:A'] }, 'always')
    ui.define(TOUCH_CONTROLS_PIECE, '<button data-touch="A">⤒</button>')
    frame(ui)
    const a = controlPart(ui, 'A')
    ui.define(TOUCH_CONTROLS_PIECE, '<button data-touch="A">⤒</button>')
    frame(ui)
    expect(controlPart(ui, 'A')).toBe(a)
  })

})

describe('the controls let go with the page, and draw inside their stick', () => {
  it('let go of every control when the page loses focus, as keys do, and press again on a new touch', () => {
    const { ui, input } = makeUi(PLATFORMER, 'always')
    frame(ui)
    const a = controlPart(ui, 'A')
    pointer(placeStick(ui), 'pointerdown', { id: 1, x: 140, y: 260 })
    pointer(a, 'pointerdown', { id: 2 })
    window.dispatchEvent(new Event('blur'))
    expect(input.heldActions()).toEqual([])
    expect(a.hasAttribute('data-held')).toBe(false)
    expect(controlPart(ui, 'knob').style.transform).toBe('')
    pointer(a, 'pointerdown', { id: 3 })
    expect(input.held('jump')).toBe(true)
    pointer(window, 'pointermove', { id: 1, x: 140, y: 260 })
    expect(input.held('right')).toBe(false)
  })

  it('keep the knob inside the stick', () => {
    const { ui } = makeUi(PLATFORMER, 'always')
    frame(ui)
    const stick = placeStick(ui)
    vi.spyOn(controlPart(ui, 'knob'), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 50, 50))
    pointer(stick, 'pointerdown', { x: 200, y: 260 })
    // 60 px of travel less the knob's own 25 px radius.
    expect(controlPart(ui, 'knob').style.transform).toBe('translate(35px, 0px)')
  })
})

describe('input.releaseAll(), for a game that opens its own menu (issue #416)', () => {
  const pads = fakeGamepads()
  beforeEach(() => pads.install())
  afterEach(() => pads.uninstall())

  it('drops keys, pad and touch and centres the stick, until each is pressed anew', () => {
    const { ui, input } = makeUi({ ...PLATFORMER, attack: ['Gamepad:A'], crouch: ['KeyC'] }, 'always')
    const pad = fakePad()
    pads.state.pads = [pad]
    frame(ui)
    const a = controlPart(ui, 'A')
    key('keydown', 'KeyC')
    pad.buttons[0] = { value: 1 }
    input.pollGamepad()
    pointer(placeStick(ui), 'pointerdown', { id: 1, x: 140, y: 260 })
    pointer(a, 'pointerdown', { id: 2 })
    expect(input.heldActions()).toEqual(['attack', 'crouch', 'jump', 'right'])
    input.releaseAll()
    expect(input.heldActions()).toEqual([])
    expect(a.hasAttribute('data-held')).toBe(false)
    expect(controlPart(ui, 'knob').style.transform).toBe('')
    // The fingers and the pad button are still down: none of them counts again by itself.
    input.pollGamepad()
    pointer(window, 'pointermove', { id: 1, x: 140, y: 260 })
    expect(input.heldActions()).toEqual([])
    pointer(a, 'pointerdown', { id: 3 })
    expect(input.heldActions()).toEqual(['jump'])
  })

  it("leaves an Action held with injectAction('hold') to the game that holds it", () => {
    const { input } = makeUi()
    input.injectAction('jump', 'hold')
    input.releaseAll()
    expect(input.heldActions()).toEqual(['jump'])
    input.injectAction('jump', 'release')
    expect(input.heldActions()).toEqual([])
  })
})
