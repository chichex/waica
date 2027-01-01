import {
  ACTION_HELD_THRESHOLD,
  connectedGamepads,
  GAMEPAD_CODE_PREFIX,
  gamepadControl,
  gamepadValues,
  GamepadSlot,
  resolveGamepadDeadZone,
} from './gamepad.js'
import { isUnknownMouseCode, MouseInput, type MouseInputOptions, type MouseMovement } from './input-mouse.js'
import { isUnknownTouchCode, type TouchResetListener, type TouchSink } from './input-touch.js'

export type ActionName = string
export type InjectedActionOperation = 'press' | 'hold' | 'release'

/** Action → source codes: `KeyboardEvent.code` values, `Gamepad:<control>` codes (ADR 0023), `Mouse:Left`/`Mouse:Right` and `Touch:` codes (ADR 0045). */
export type InputBindings = Record<string, string[]>

/** Neutral engine baseline; archetypes own their action vocabulary. */
export const DEFAULT_BINDINGS: Readonly<InputBindings> = {}

/** An injection's checked `value`, or why it is rejected. */
export type InjectedValueCheck = { value: number | undefined } | { error: string }

/**
 * The injection value rule Input and the Runtime Bridge share: only `hold`
 * takes a value, a finite number in (0, 1]; an absent value always passes.
 */
export function checkInjectedValue(operation: InjectedActionOperation, value: unknown): InjectedValueCheck {
  if (value === undefined) return { value }
  if (operation !== 'hold') return { error: `${operation} does not accept a value; only hold does.` }
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
    return { error: 'value must be a finite number greater than 0 and at most 1.' }
  }
  return { value }
}

export interface InputOptions extends MouseInputOptions {
  /** Radial stick dead zone in [0, 1); absent or invalid means 0.2. */
  gamepadDeadZone?: number
}

/**
 * Module-private key for the touch sink. Not exported, so `input[TOUCH]()`
 * cannot be spelled outside this file: `touchSinkOf` (exported, but not
 * from the package entry) is the touch controls' only way in.
 */
const TOUCH = Symbol('waica.input.touch')

/** Minimum change in a dead-zoned pad value to switch device, not to drive an Action. */
const PAD_ACTIVITY_DELTA = 0.05

/**
 * Action-based input with archetype default bindings. Sources are keys,
 * player 1's standard gamepad (ADR 0023), the mouse buttons on the game
 * canvas and the on-screen touch controls (ADR 0045); every Action has a
 * 0..1 value, the max across its sources, and is held at 0.5 or above. The
 * mouse also reports its locked movement and the wheel per Simulation Step
 * (issue #181).
 */
export class Input {
  private readonly bindings = new Map<string, Set<string>>()
  private readonly down = new Set<string>()
  /** Codes of any device pressed since the last step closed, even if already released. */
  private readonly justDown = new Set<string>()
  private readonly injectedHolds = new Map<ActionName, number>()
  private readonly injectedJustDown = new Set<ActionName>()
  private readonly injectedPresses = new Set<ActionName>()
  private readonly used = new Set<string>()
  private readonly deadZone: number
  private readonly padSlot = new GamepadSlot()
  /** Live pad values by code, after the last poll; disarmed codes read 0. */
  private padValues = new Map<string, number>()
  /** Pad codes released while held: they count again only after dropping below the threshold. */
  private readonly disarmed = new Set<string>()
  /** Actions held when the last step closed: a press is a step that starts from none of them (CA-5). */
  private heldAtStepEnd = new Set<ActionName>()
  /** Mouse buttons press `Mouse:` codes into the same sets keys use, so they behave exactly as keys. */
  private readonly mouse: MouseInput
  /** The on-screen stick's halves by `Touch:` code; touch buttons press `down` as keys do. */
  private readonly touchValues = new Map<string, number>()
  private readonly touchSink: TouchSink
  private readonly touchResetListeners = new Set<TouchResetListener>()
  private lastInputWasTouch: boolean | null = null
  /** Last meaningful value per physical pad control, independent of disarming and Action values. */
  private readonly physicalPadValues = new Map<string, number>()

  /** Installs exactly the action map supplied by the active archetype/project. */
  constructor(bindings: Readonly<InputBindings> = DEFAULT_BINDINGS, options: InputOptions = {}) {
    const warned = new Set<string>()
    for (const [action, codes] of Object.entries(bindings)) {
      this.bindings.set(action, new Set(codes))
      for (const code of codes) warnUnknownCode(code, warned)
    }
    this.deadZone = resolveGamepadDeadZone(options.gamepadDeadZone, (message) => {
      console.warn(message)
    })
    const keyLike = {
      press: (code: string) => this.press(code),
      release: (code: string) => this.down.delete(code),
      binds: (code: string) => [...this.bindings.values()].some((codes) => codes.has(code)),
    }
    this.mouse = new MouseInput(keyLike, options)
    this.touchSink = {
      lastInputWasTouch: () => this.lastInputWasTouch,
      press: keyLike.press,
      release: keyLike.release,
      setValue: (code, value) => {
        this.notePress(code, this.touchValues.get(code), value)
        if (value > 0) this.touchValues.set(code, value)
        else this.touchValues.delete(code)
      },
      onReset: (listener) => {
        this.touchResetListeners.add(listener)
        return () => {
          this.touchResetListeners.delete(listener)
        }
      },
    }
    window.addEventListener('pointerdown', this.onPhysicalPointer, true)
    window.addEventListener('pointermove', this.onPhysicalPointer, true)
    window.addEventListener('wheel', this.noteNonTouch, { capture: true, passive: true })
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.releaseAll)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
  }

  /** Is the action held this frame (some source at 0.5 or above)? */
  held(action: ActionName): boolean {
    return this.value(action) >= ACTION_HELD_THRESHOLD
  }

  /**
   * Was the action pressed exactly this frame? True when no source held it
   * as the last step closed and some source holds it now, or held it since
   * even if already released (a tap between steps).
   */
  justPressed(action: ActionName): boolean {
    if (this.heldAtStepEnd.has(action)) return false
    return (
      this.held(action) ||
      this.injectedJustDown.has(action) ||
      this.isActive(action, this.justDown)
    )
  }

  /**
   * The action's 0..1 value: the max across its sources — 1 for a key that
   * is down, a pad button's value, a stick half's dead-zoned component, an
   * injected hold's value. 0 for an unknown or unbound action.
   */
  value(action: ActionName): number {
    const codes = this.bindings.get(action)
    if (!codes) return 0
    let value = this.injectedPresses.has(action) ? 1 : (this.injectedHolds.get(action) ?? 0)
    for (const code of codes) {
      if (this.down.has(code)) return 1
      value = Math.max(value, this.padValues.get(code) ?? 0, this.touchValues.get(code) ?? 0)
    }
    return value
  }

  /** Installed semantic action names in deterministic order. */
  availableActions(): ActionName[] {
    return [...this.bindings.keys()].sort()
  }

  /**
   * The source codes bound to the action, in their declared order (e.g.
   * `['KeyE', 'Space']`); `[]` for an unknown or unbound action. A new
   * array every call: mutating it never changes the bindings.
   */
  bindingsFor(action: ActionName): string[] {
    return [...(this.bindings.get(action) ?? [])]
  }

  /** Currently held semantic action names in deterministic order. */
  heldActions(): ActionName[] {
    return this.availableActions().filter((action) => this.held(action))
  }

  /** The value of every held action, keyed in the same order as heldActions(). */
  actionValues(): Record<ActionName, number> {
    return Object.fromEntries(this.heldActions().map((action) => [action, this.value(action)]))
  }

  /**
   * Injects an action by semantic name; false means the action is not
   * installed. `hold` takes an optional value in (0, 1] (default 1) and is
   * one more source of the action: below 0.5 it moves it without holding it.
   * A value outside (0, 1], or any value on `press`/`release`, throws a
   * RangeError before anything changes (checkInjectedValue, the Runtime
   * Bridge's rule).
   */
  injectAction(action: ActionName, operation: InjectedActionOperation, value?: number): boolean {
    const checked = checkInjectedValue(operation, value)
    if ('error' in checked) throw new RangeError(checked.error)
    if (!this.bindings.has(action)) return false
    if (operation === 'release') {
      this.injectedHolds.delete(action)
      this.injectedPresses.delete(action)
      return true
    }
    const wasHeld = this.held(action)
    if (operation === 'hold') {
      // A queued press becomes this persistent hold rather than a second edge.
      this.injectedPresses.delete(action)
      this.injectedHolds.set(action, checked.value ?? 1)
    } else if (!wasHeld) {
      this.injectedPresses.add(action)
    }
    if (!wasHeld && this.held(action)) this.injectedJustDown.add(action)
    return true
  }

  /** -1..1 axis from two actions (left/right by default): value(positive) − value(negative). */
  axis(negative: ActionName = 'left', positive: ActionName = 'right'): number {
    return this.value(positive) - this.value(negative)
  }

  /**
   * Reads player 1's pad. The Game calls this once per Simulation Step,
   * before component updates, and once in a simulating frame with no step,
   * so a tap that ends before the next step still counts as a press.
   */
  pollGamepad(): void {
    const { pad, lostActive } = this.padSlot.poll(connectedGamepads())
    // No pad, none lost and no pad values: nothing can change (the common keyboard-only case).
    if (!pad && !lostActive && this.padValues.size === 0) return
    if (lostActive) {
      this.releasePad()
      this.physicalPadValues.clear()
    }
    const raw = pad ? gamepadValues(pad, this.deadZone) : new Map<string, number>()
    if (padActed(raw, this.physicalPadValues)) this.noteNonTouch()
    this.applyPadValues(raw)
  }

  /** Freezes the mouse movement and wheel since the last step; the Game calls this beside pollGamepad(). */
  pollMouse(): void {
    this.mouse.poll()
  }

  /** The mouse movement of this Simulation Step while the pointer is locked to the canvas, in CSS px; zero between steps. */
  mouseMovement(): MouseMovement {
    return this.mouse.movement()
  }

  /** The wheel delta of this Simulation Step over the canvas, in CSS px (positive scrolls down); zero between steps. */
  wheelDelta(): number {
    return this.mouse.wheelDelta()
  }

  /** Adds a mouse movement to the next step as if the pointer were locked (the Runtime Bridge's `look`). */
  injectLook(dx: number, dy: number): void {
    this.mouse.inject(dx, dy)
  }

  /** Gives the pointer back if it is locked to the game canvas; a lock elsewhere is not the game's. */
  releasePointerLock(): void {
    this.mouse.releaseLock()
  }

  /** Asks the browser to lock the pointer to the game canvas. */
  requestPointerLock(): void {
    this.mouse.requestLock()
  }

  /** Is the pointer locked to the game canvas? */
  get pointerLocked(): boolean {
    return this.mouse.locked
  }

  /**
   * Marks this frame's press of the action as spent, so consumers that
   * honor consumption (state-machine 'input:' triggers) ignore it. One
   * press does one thing: the press that launches a ground jump can't
   * also fire a "key press jump" transition on the very same frame.
   */
  consume(action: ActionName): void {
    this.used.add(action)
  }

  /** Was this frame's press already spent by someone? */
  consumed(action: ActionName): boolean {
    return this.used.has(action)
  }

  /** Called by the Game at the end of each frame. */
  endFrame(): void {
    this.justDown.clear()
    this.injectedJustDown.clear()
    this.injectedPresses.clear()
    this.used.clear()
    this.mouse.endStep()
    this.heldAtStepEnd = new Set(this.heldActions())
  }

  dispose(): void {
    this.injectedHolds.clear()
    this.injectedJustDown.clear()
    this.injectedPresses.clear()
    this.mouse.dispose()
    window.removeEventListener('pointerdown', this.onPhysicalPointer, true)
    window.removeEventListener('pointermove', this.onPhysicalPointer, true)
    window.removeEventListener('wheel', this.noteNonTouch, true)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.releaseAll)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
  }

  /** Engine-internal: see touchSinkOf. */
  [TOUCH](): TouchSink {
    return this.touchSink
  }

  private isActive(action: ActionName, set: Set<string>): boolean {
    const codes = this.bindings.get(action)
    if (!codes) return false
    for (const code of codes) if (set.has(code)) return true
    return false
  }

  /** Records new pad presses after filtering out controls still held after a release. */
  private applyPadValues(raw: Map<string, number>): void {
    const values = this.disarmed.size > 0 ? new Map(raw) : raw
    for (const [code, value] of raw) {
      if (value < ACTION_HELD_THRESHOLD) this.disarmed.delete(code)
      else if (this.disarmed.has(code)) values.set(code, 0)
      else this.notePress(code, this.padValues.get(code), value)
    }
    this.padValues = values
  }

  /** Every pad source reads 0; the ones that were held stay released until they drop below the threshold. */
  private releasePad(): void {
    for (const [code, value] of this.padValues) {
      if (value >= ACTION_HELD_THRESHOLD) this.disarmed.add(code)
    }
    this.padValues = new Map()
  }

  /**
   * Lets go of every device: keys, mouse buttons, the pad and the touch
   * controls, whose stick re-centres. The page losing focus does it by
   * itself; a game calls it as it opens its own menu or covers the screen.
   * What is still down counts again once it is pressed anew. A hold made
   * with `injectAction(action, 'hold')` stays until the game releases it.
   */
  releaseAll = (): void => {
    this.down.clear()
    this.justDown.clear()
    this.touchValues.clear()
    this.releasePad()
    for (const listener of this.touchResetListeners) listener('release')
  }

  private noteNonTouch = (): void => {
    if (this.lastInputWasTouch === false) return
    this.lastInputWasTouch = false
    for (const listener of this.touchResetListeners) listener('non-touch')
  }

  private onPhysicalPointer = (event: PointerEvent): void => {
    // Touch's compatibility mouse events are MouseEvents, not mouse PointerEvents.
    if (event.pointerType === 'mouse') this.noteNonTouch()
    else if (event.pointerType === 'touch') this.lastInputWasTouch = true
  }

  private onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') this.releaseAll()
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return
    this.noteNonTouch()
    this.press(e.code)
  }

  /** A key or mouse button went down. */
  private press(code: string): void {
    this.down.add(code)
    this.justDown.add(code)
  }

  /** An analog source went from `before` to `value`: crossing the held threshold upwards is a press, kept as a key's is. */
  private notePress(code: string, before: number | undefined, value: number): void {
    if ((before ?? 0) < ACTION_HELD_THRESHOLD && value >= ACTION_HELD_THRESHOLD) this.justDown.add(code)
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code)
  }
}

/**
 * Engine-internal: what the on-screen touch controls press in `input`
 * (ADR 0045). Exported for `TouchControls`, never from the package entry.
 */
export function touchSinkOf(input: Input): TouchSink {
  return input[TOUCH]()
}

/**
 * Whether a control was pushed since its last reading. Only a push counts: small pushes add up against the lowest
 * reading since the last one that counted, so a control going back to rest, or noise around any value, never does.
 */
function padActed(values: ReadonlyMap<string, number>, previous: Map<string, number>): boolean {
  let acted = false
  for (const [code, value] of values) {
    const before = previous.get(code) ?? 0
    const pushed = value - before >= PAD_ACTIVITY_DELTA
    if (pushed) acted = true
    else if (value >= before) continue
    if (value > 0) previous.set(code, value)
    else previous.delete(code)
  }
  return acted
}

/** The device an unknown prefixed code names, or null for a known one or a key. */
function unknownDevice(code: string): string | null {
  if (code.startsWith(GAMEPAD_CODE_PREFIX) && !gamepadControl(code)) return 'gamepad'
  if (isUnknownMouseCode(code)) return 'mouse'
  return isUnknownTouchCode(code) ? 'touch' : null
}

/** An unknown `Gamepad:`, `Mouse:` or `Touch:` code never matches; it is reported once per code per Input. */
function warnUnknownCode(code: string, warned: Set<string>): void {
  if (warned.has(code)) return
  const device = unknownDevice(code)
  if (!device) return
  warned.add(code)
  console.warn(`[waica] unknown ${device} binding "${code}": it never matches.`)
}
