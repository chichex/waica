// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Input, type InputBindings } from './input'
import { Stats } from './stats'
import { defined } from './test-support'
import { TOUCH_CONTROLS_PIECE, type TouchControlsMode } from './touch-controls'
import { touchActionLabel } from './touch-pad'
import { GameUi } from './ui'

const PLATFORMER: InputBindings = {
  left: ['ArrowLeft', 'Touch:StickLeft'],
  right: ['ArrowRight', 'Touch:StickRight'],
  jump: ['Space', 'Touch:A'],
  shoot: ['KeyF', 'Touch:B'],
}

const disposers: Array<() => void> = []

/** A primary pointer that is coarse (a phone, a tablet) or fine (a mouse). */
function pointerIsCoarse(coarse: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches: coarse && query === '(pointer: coarse)', media: query }) as MediaQueryList,
  )
}

function makeUi(bindings: InputBindings = PLATFORMER, touchControls?: TouchControlsMode) {
  const host = document.createElement('div')
  document.body.append(host)
  const input = new Input(bindings)
  const ui = new GameUi(new Stats(), () => host, { input, touchControls })
  disposers.push(() => {
    ui.dispose()
    input.dispose()
  })
  return { ui, input, host }
}

/** The game loop's once-a-frame call. */
function frame(ui: GameUi): void {
  ui.setActive(true)
}

function controlPart(ui: GameUi, name: string): HTMLElement {
  return defined(ui.element(TOUCH_CONTROLS_PIECE)?.querySelector<HTMLElement>(`[data-touch="${name}"]`))
}

interface PointerAt {
  id?: number
  x?: number
  y?: number
  type?: string
}

function pointer(target: EventTarget, kind: string, { id = 1, x = 0, y = 0, type = 'touch' }: PointerAt = {}): void {
  target.dispatchEvent(
    new PointerEvent(kind, { pointerId: id, clientX: x, clientY: y, button: 0, pointerType: type, bubbles: true, composed: true }),
  )
}

/** The stick drawn 120 px wide with its top-left corner at (20, 200): centre (80, 260), travel 60. */
function placeStick(ui: GameUi): HTMLElement {
  const stick = controlPart(ui, 'stick')
  vi.spyOn(stick, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 200, 120, 120))
  return stick
}

beforeEach(() => {
  document.body.innerHTML = ''
  pointerIsCoarse(false)
})

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  vi.restoreAllMocks()
})

describe('when the touch controls show (ADR 0045)', () => {
  it('shows them on a device whose primary pointer is coarse', () => {
    pointerIsCoarse(true)
    const { ui } = makeUi()
    expect(ui.touchControls.mode).toBe('auto')
    expect(ui.touchControls.visible).toBe(false)
    frame(ui)
    expect(ui.touchControls.visible).toBe(true)
    expect(ui.isVisible(TOUCH_CONTROLS_PIECE)).toBe(true)
  })

  it('keeps them off a mouse-and-keyboard device until its first touch on the page', () => {
    const { ui } = makeUi()
    frame(ui)
    expect(ui.touchControls.visible).toBe(false)
    expect(ui.has(TOUCH_CONTROLS_PIECE)).toBe(false)
    pointer(document.body, 'pointerdown', { type: 'mouse' })
    frame(ui)
    expect(ui.touchControls.visible).toBe(false)
    pointer(document.body, 'pointerdown', { type: 'touch' })
    frame(ui)
    expect(ui.touchControls.visible).toBe(true)
  })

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
    disposers.push(() => bare.dispose())
    frame(bare)
    expect(bare.touchControls.visible).toBe(false)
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
