import { DEFAULT_GAMEPAD_DEAD_ZONE, radialDeadZone } from './gamepad.js'

/**
 * The on-screen touch controls as Input sources (ADR 0045): their `Touch:`
 * binding codes, beside keys, `Gamepad:` and `Mouse:` codes, and the stick's
 * analog values. `TouchControls` draws and wires the controls; this module
 * only knows the codes and the numbers.
 */

/** The prefix of an on-screen control's binding code. */
export const TOUCH_CODE_PREFIX = 'Touch:'

/** The on-screen stick's halves; "Up" is towards the top of the screen. */
export const TOUCH_STICK_CODES = {
  left: 'Touch:StickLeft',
  right: 'Touch:StickRight',
  up: 'Touch:StickUp',
  down: 'Touch:StickDown',
} as const

/** The default piece's buttons: A sits in the corner, B, X and Y around it. */
export const TOUCH_BUTTON_CODES = ['Touch:A', 'Touch:B', 'Touch:X', 'Touch:Y'] as const

/**
 * The default piece's `Touch:` codes: the stick halves, then the buttons. An
 * Action can bind any other name too, for a button of the project's own piece
 * (`Touch:Order` for its `data-touch="Order"`).
 */
export const TOUCH_CODES: readonly string[] = [...Object.values(TOUCH_STICK_CODES), ...TOUCH_BUTTON_CODES]

/** The stick's own parts in the piece, by `data-touch`: no button can take their names. */
const TOUCH_STICK_PARTS = ['stick', 'knob'] as const

export type TouchStickPart = (typeof TOUCH_STICK_PARTS)[number]

const UNKNOWN_TOUCH_CODES: ReadonlySet<string> = new Set(
  ['', ...TOUCH_STICK_PARTS].map((name) => TOUCH_CODE_PREFIX + name),
)

/**
 * True for a `Touch:` code no piece can report, which therefore never
 * matches: one with no name, or with the name of a stick's part. Whether the
 * piece has the button any other code names is for `TouchControls` to tell.
 */
export function isUnknownTouchCode(code: string): boolean {
  return UNKNOWN_TOUCH_CODES.has(code)
}

/**
 * Each stick half's 0..1 value for a thumb `dx`, `dy` CSS px from the
 * stick's centre (y grows down the screen), on a stick of travel `radius`:
 * the travel over the radius, clamped to 1, through the pad's radial dead
 * zone (ADR 0023), each half the positive part of its component. A stick
 * with no size reads centred.
 */
export function touchStickValues(dx: number, dy: number, radius: number): Map<string, number> {
  const length = Math.hypot(dx, dy)
  const scale = radius > 0 && length > 0 ? Math.min(1, length / radius) / length : 0
  const stick = radialDeadZone(dx * scale, dy * scale, DEFAULT_GAMEPAD_DEAD_ZONE)
  return new Map([
    [TOUCH_STICK_CODES.left, Math.max(0, -stick.x)],
    [TOUCH_STICK_CODES.right, Math.max(0, stick.x)],
    [TOUCH_STICK_CODES.up, Math.max(0, -stick.y)],
    [TOUCH_STICK_CODES.down, Math.max(0, stick.y)],
  ])
}

/**
 * Where the knob sits for a thumb `dx`, `dy` from the stick's centre: the
 * thumb's own offset, pulled back onto the rim once it leaves the stick.
 */
export function touchKnobOffset(dx: number, dy: number, radius: number): { x: number; y: number } {
  const length = Math.hypot(dx, dy)
  if (length <= radius || length === 0) return { x: dx, y: dy }
  const scale = Math.max(0, radius) / length
  return { x: dx * scale, y: dy * scale }
}

export type TouchResetListener = (reason: 'release' | 'non-touch') => void

/** What the on-screen controls press in the Input they belong to: a button as a key, a stick half as an analog value. */
export interface TouchSink {
  press(code: string): void
  release(code: string): void
  /** Sets an analog source's value; 0 lets it go. */
  setValue(code: string, value: number): void
  /** Null until the first physical input; injections do not affect this. */
  lastInputWasTouch(): boolean | null
  /** Notifies touch consumers of a release or a switch away from touch. Returns an unsubscribe. */
  onReset(listener: TouchResetListener): () => void
}
