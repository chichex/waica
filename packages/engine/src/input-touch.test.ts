// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Input, touchSinkOf, type InputBindings } from './input'
import {
  isUnknownTouchCode,
  TOUCH_BUTTON_CODES,
  TOUCH_CODES,
  TOUCH_STICK_CODES,
  touchKnobOffset,
  touchStickValues,
} from './input-touch'

const inputs: Input[] = []

function makeInput(bindings: InputBindings): Input {
  const input = new Input(bindings)
  inputs.push(input)
  return input
}

afterEach(() => {
  for (const input of inputs.splice(0)) input.dispose()
})

describe('Touch: codes', () => {
  it('names the stick halves, then the four buttons', () => {
    expect(TOUCH_CODES).toEqual([
      'Touch:StickLeft',
      'Touch:StickRight',
      'Touch:StickUp',
      'Touch:StickDown',
      'Touch:A',
      'Touch:B',
      'Touch:X',
      'Touch:Y',
    ])
    expect(TOUCH_BUTTON_CODES).toEqual(['Touch:A', 'Touch:B', 'Touch:X', 'Touch:Y'])
  })

  it('takes any name but an empty one and those of the stick’s own parts, and no other source', () => {
    const touch = ['Touch:', 'Touch:stick', 'Touch:knob', 'Touch:StickLeft', 'Touch:A', 'Touch:Order', 'Touch:a"b']
    expect([...touch, 'KeyA', 'Gamepad:A'].filter((code) => isUnknownTouchCode(code))).toEqual([
      'Touch:',
      'Touch:stick',
      'Touch:knob',
    ])
  })
})

describe('touchStickValues', () => {
  it('reads the travel over the radius, past the 0.2 radial dead zone, as stick halves', () => {
    const right = touchStickValues(60, 0, 60)
    expect(right.get(TOUCH_STICK_CODES.right)).toBeCloseTo(1)
    expect(right.get(TOUCH_STICK_CODES.left)).toBe(0)
    const half = touchStickValues(0, -36, 60)
    // 0.6 of the travel, rescaled past the dead zone: (0.6 - 0.2) / 0.8.
    expect(half.get(TOUCH_STICK_CODES.up)).toBeCloseTo(0.5)
    expect(half.get(TOUCH_STICK_CODES.down)).toBe(0)
  })

  it('clamps a thumb past the rim to full travel and reads a thumb inside the dead zone as centred', () => {
    expect(touchStickValues(-500, 0, 60).get(TOUCH_STICK_CODES.left)).toBeCloseTo(1)
    expect([...touchStickValues(10, -5, 60).values()]).toEqual([0, 0, 0, 0])
  })

  it('splits a diagonal into its two halves, and a stick with no size reads centred', () => {
    const diagonal = touchStickValues(60, 60, 60)
    expect(diagonal.get(TOUCH_STICK_CODES.right)).toBeCloseTo(Math.SQRT1_2)
    expect(diagonal.get(TOUCH_STICK_CODES.down)).toBeCloseTo(Math.SQRT1_2)
    expect([...touchStickValues(30, 0, 0).values()]).toEqual([0, 0, 0, 0])
  })
})

describe('touchKnobOffset', () => {
  it('follows the thumb inside the stick and stays on the rim outside it', () => {
    expect(touchKnobOffset(10, -20, 60)).toEqual({ x: 10, y: -20 })
    const rim = touchKnobOffset(120, 0, 60)
    expect(rim.x).toBeCloseTo(60)
    expect(rim.y).toBeCloseTo(0)
  })
})

describe('touch buttons in Input (ADR 0045)', () => {
  it('holds an Action while a touch button bound to it is pressed, as a key', () => {
    const input = makeInput({ jump: ['Space', 'Touch:A'] })
    const sink = touchSinkOf(input)
    sink.press('Touch:A')
    expect(input.held('jump')).toBe(true)
    expect(input.justPressed('jump')).toBe(true)
    expect(input.value('jump')).toBe(1)
    input.endFrame()
    expect(input.justPressed('jump')).toBe(false)
    sink.release('Touch:A')
    expect(input.held('jump')).toBe(false)
  })

  it('keeps a tap that starts and ends between two steps as that step’s press', () => {
    const input = makeInput({ jump: ['Touch:A'] })
    const sink = touchSinkOf(input)
    sink.press('Touch:A')
    sink.release('Touch:A')
    expect(input.justPressed('jump')).toBe(true)
    input.endFrame()
    expect(input.justPressed('jump')).toBe(false)
  })

})

describe('a push of the touch stick between two steps (issue #412)', () => {
  it('is the next step’s press once it passes 0.5, even if the stick is centred again', () => {
    const input = makeInput({ left: ['Touch:StickLeft'], right: ['Touch:StickRight'] })
    const sink = touchSinkOf(input)
    for (const value of [0.8, 0]) sink.setValue('Touch:StickRight', value)
    for (const value of [0.4, 0]) sink.setValue('Touch:StickLeft', value)
    expect(input.heldActions()).toEqual([])
    expect(input.justPressed('right')).toBe(true)
    expect(input.justPressed('left')).toBe(false)
    input.endFrame()
    expect(input.justPressed('right')).toBe(false)
  })
})

describe('touch stick halves in Input (ADR 0045)', () => {
  it('moves an Action by the stick half bound to it, the largest of its sources winning', () => {
    const input = makeInput({ left: ['ArrowLeft', 'Touch:StickLeft'], right: ['Touch:StickRight'] })
    const sink = touchSinkOf(input)
    sink.setValue('Touch:StickRight', 0.3)
    expect(input.value('right')).toBeCloseTo(0.3)
    expect(input.held('right')).toBe(false)
    expect(input.axis('left', 'right')).toBeCloseTo(0.3)
    sink.setValue('Touch:StickRight', 0.8)
    expect(input.held('right')).toBe(true)
    expect(input.actionValues()).toEqual({ right: 0.8 })
    sink.setValue('Touch:StickRight', 0)
    expect(input.value('right')).toBe(0)
  })

  it('never reads a touch code no Action binds', () => {
    const input = makeInput({ jump: ['Space'] })
    touchSinkOf(input).press('Touch:A')
    touchSinkOf(input).setValue('Touch:StickLeft', 1)
    expect(input.heldActions()).toEqual([])
  })

  it('lets go of every touch source when the window loses focus', () => {
    const input = makeInput({ jump: ['Touch:A'], right: ['Touch:StickRight'] })
    const sink = touchSinkOf(input)
    sink.press('Touch:A')
    sink.setValue('Touch:StickRight', 1)
    window.dispatchEvent(new Event('blur'))
    expect(input.heldActions()).toEqual([])
  })

  it('warns once for each Touch: code that can never match, and not for a name of the project’s own', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    makeInput({ jump: ['Touch:', 'Touch:'], left: ['Touch:StickLeft', 'Touch:stick'], order: ['Touch:Order', 'Touch:knob'] })
    expect(warn.mock.calls).toEqual([
      ['[waica] unknown touch binding "Touch:": it never matches.'],
      ['[waica] unknown touch binding "Touch:stick": it never matches.'],
      ['[waica] unknown touch binding "Touch:knob": it never matches.'],
    ])
  })
})
