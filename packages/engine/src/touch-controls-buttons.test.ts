// @vitest-environment happy-dom
// The buttons a project's own touch-controls piece names, as many as it draws (issue #416, ADR 0045).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InputBindings } from './input'
import {
  controlPart,
  disposeTouchUis,
  frame,
  makeUi,
  mountedTouchParts,
  placeStick,
  PLATFORMER,
  pointer,
  pointerIsCoarse,
} from './test-touch-controls'
import { TOUCH_CONTROLS_PIECE, type TouchControlsMode } from './touch-controls'

function button(name: string): string {
  return `<button data-touch="${name}"><span data-touch-label></span></button>`
}

/** A project's own piece: the stick, the four stock buttons and two it names itself. */
const OWN_PIECE = `<div data-touch="stick"><div data-touch="knob"></div></div>${['A', 'B', 'X', 'Y', 'Order', 'Map'].map(button).join('')}`

const OWN_BINDINGS: InputBindings = {
  ...PLATFORMER,
  dash: ['Touch:X'],
  swap: ['Touch:Y'],
  order: ['KeyO', 'Touch:Order'],
  openMap: ['Touch:Map'],
}

function makeOwnUi(bindings: InputBindings = OWN_BINDINGS, mode: TouchControlsMode = 'always', piece = OWN_PIECE) {
  const made = makeUi(bindings, mode)
  made.ui.define(TOUCH_CONTROLS_PIECE, piece)
  return made
}

function spyWarn() {
  return vi.spyOn(console, 'warn').mockImplementation(() => {})
}

/** The arguments of the warning of a bound name the piece has no button for. */
function noButton(name: string): [string] {
  return [
    `[waica] touch binding ${JSON.stringify(`Touch:${name}`)} has no button: the project's touch-controls piece has no element with data-touch=${JSON.stringify(name)}.`,
  ]
}

beforeEach(() => {
  document.body.innerHTML = ''
  pointerIsCoarse(false)
})

afterEach(() => {
  disposeTouchUis()
  vi.restoreAllMocks()
})

describe('a button the project names', () => {
  it('fires its Action beside the stick and another button, each following its own finger', () => {
    const { ui, input } = makeOwnUi()
    frame(ui)
    const order = controlPart(ui, 'Order')
    pointer(placeStick(ui), 'pointerdown', { id: 1, x: 140, y: 260 })
    pointer(controlPart(ui, 'A'), 'pointerdown', { id: 2 })
    pointer(order, 'pointerdown', { id: 3 })
    expect(input.heldActions()).toEqual(['jump', 'order', 'right'])
    expect(order.hasAttribute('data-held')).toBe(true)
    pointer(window, 'pointerup', { id: 2 })
    expect(input.heldActions()).toEqual(['order', 'right'])
    pointer(window, 'pointerup', { id: 3 })
    expect(input.heldActions()).toEqual(['right'])
    expect(order.hasAttribute('data-held')).toBe(false)
  })

  it('has no limit: six buttons each fire their own Action', () => {
    const { ui, input } = makeOwnUi()
    frame(ui)
    const actions = { A: 'jump', B: 'shoot', X: 'dash', Y: 'swap', Order: 'order', Map: 'openMap' }
    for (const [name, action] of Object.entries(actions)) {
      pointer(controlPart(ui, name), 'pointerdown')
      expect(input.heldActions()).toEqual([action])
      pointer(window, 'pointerup')
    }
    expect(controlPart(ui, 'Map').textContent).toBe('Open map')
  })
})

describe('a button the project names, as a stock one', () => {
  it('hides while no Action binds it, and leaves the stick and its knob shown', () => {
    const { ui } = makeOwnUi(PLATFORMER)
    frame(ui)
    const shown = ['stick', 'knob', 'A', 'B', 'X', 'Y', 'Order', 'Map'].filter((name) => controlPart(ui, name).style.display === '')
    expect(shown).toEqual(['stick', 'knob', 'A', 'B'])
  })

  it('lets go when the page loses focus', () => {
    const { ui, input } = makeOwnUi()
    frame(ui)
    const order = controlPart(ui, 'Order')
    pointer(order, 'pointerdown')
    window.dispatchEvent(new Event('blur'))
    expect(input.held('order')).toBe(false)
    expect(order.hasAttribute('data-held')).toBe(false)
  })
})

describe('a bound name the piece has no button for', () => {
  const MISTYPED: InputBindings = {
    jump: ['Touch:A', 'Touch:a'],
    left: ['Touch:Stickleft'],
    order: ['Touch:Order'],
    send: ['Touch:Ordr'],
  }

  it.each(['auto', 'never'] as const)("warns once on the first frame on a desktop in '%s', and mounts nothing", (mode) => {
    const warn = spyWarn()
    const { ui, host } = makeOwnUi(MISTYPED, mode)
    // The overlay is already drawn, so a piece mounted hidden would show in it.
    ui.define('hud', '<i>hud</i>')
    ui.show('hud')
    expect(warn).not.toHaveBeenCalled()
    frame(ui)
    frame(ui)
    expect(warn.mock.calls).toEqual([noButton('a'), noButton('Stickleft'), noButton('Ordr')])
    expect(mountedTouchParts(host)).toHaveLength(0)
    ui.touchControls.mode = 'always'
    frame(ui)
    expect(mountedTouchParts(host)).toHaveLength(8)
    expect(warn).toHaveBeenCalledTimes(3)
  })

  it('warns when the project has no piece of its own, without defining the default one', () => {
    const warn = spyWarn()
    const { ui, host } = makeUi({ order: ['Touch:Order'] })
    frame(ui)
    expect(warn.mock.calls).toEqual([noButton('Order')])
    expect(ui.has(TOUCH_CONTROLS_PIECE)).toBe(false)
    expect(mountedTouchParts(host)).toHaveLength(0)
  })

  it('says nothing of a stock control the piece leaves out', () => {
    const warn = spyWarn()
    const { ui } = makeOwnUi(PLATFORMER, 'always', button('A'))
    frame(ui)
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('a name with quotes, a backslash or a line break', () => {
  const NAMES = ['a"b', "a'b", 'a\\b', 'a\nb', 'a]b']
  const BINDINGS: InputBindings = Object.fromEntries(NAMES.map((name, index) => [`act${index}`, [`Touch:${name}`]]))

  it('is a button like any other', () => {
    const warn = spyWarn()
    const piece = NAMES.map((name) => button(name.replace('"', '&quot;'))).join('')
    const { ui, input } = makeOwnUi(BINDINGS, 'always', piece)
    frame(ui)
    const buttons = [...(ui.element(TOUCH_CONTROLS_PIECE)?.querySelectorAll('button') ?? [])]
    expect(buttons.map((element) => element.getAttribute('data-touch'))).toEqual(NAMES)
    for (const [index, element] of buttons.entries()) {
      pointer(element, 'pointerdown')
      expect(input.heldActions()).toEqual([`act${index}`])
      pointer(window, 'pointerup')
    }
    expect(warn).not.toHaveBeenCalled()
  })

  it('warns without throwing when the piece has no such button', () => {
    const warn = spyWarn()
    const { ui } = makeOwnUi(BINDINGS)
    expect(() => frame(ui)).not.toThrow()
    expect(warn.mock.calls).toEqual(NAMES.map(noButton))
  })

  it('hides without throwing when no Action binds it', () => {
    const { ui } = makeOwnUi(PLATFORMER, 'always', button('a&quot;b') + button('a\\b'))
    expect(() => frame(ui)).not.toThrow()
    const buttons = [...(ui.element(TOUCH_CONTROLS_PIECE)?.querySelectorAll('button') ?? [])]
    expect(buttons.map((element) => element.style.display)).toEqual(['none', 'none'])
  })
})
