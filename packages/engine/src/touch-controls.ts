import { touchSinkOf, type Input } from './input.js'
import { isUnknownTouchCode, TOUCH_CODE_PREFIX, TOUCH_CODES, type TouchSink } from './input-touch.js'
import { DEFAULT_TOUCH_CONTROLS_PIECE } from './touch-controls-piece.js'
import { touchButtons, TouchPad } from './touch-pad.js'

/** When the on-screen touch controls show: with touch input (`'auto'`), `'always'` or `'never'`. */
export type TouchControlsMode = 'auto' | 'always' | 'never'

const MODES: ReadonlySet<string> = new Set<TouchControlsMode>(['auto', 'always', 'never'])

/** The UI Piece the controls are: the engine's default unless the project defines its own. */
export const TOUCH_CONTROLS_PIECE = 'touch-controls'

/** The slice of `GameUi` the controls mount through. */
export interface TouchControlsUi {
  has(name: string): boolean
  define(name: string, html: string): void
  show(name: string): void
  hide(name: string): void
  element(name: string): HTMLElement | null
}

export interface TouchControlsOptions {
  ui: TouchControlsUi
  /** A defined piece's HTML, read without mounting the piece. */
  source: (name: string) => string | undefined
  /** The Input the controls press; without one nothing is bound and they never show. */
  input?: Input
  /** Absent means `'auto'`. */
  mode?: TouchControlsMode
  /** Drops the current orbit gesture and its unread movement. */
  cancelLook?: () => void
}

function isMode(value: unknown): value is TouchControlsMode {
  return typeof value === 'string' && MODES.has(value)
}

/** `value` if it is a mode; otherwise warns and gives null. */
function checkedMode(value: unknown): TouchControlsMode | null {
  if (isMode(value)) return value
  console.warn(`[waica] touchControls must be 'auto', 'always' or 'never'; got ${JSON.stringify(value)}.`)
  return null
}

/** Each `Touch:` code some Action binds → the first such Action, in `availableActions()` order. */
function boundTouchCodes(input: Input | undefined): Map<string, string> {
  const bound = new Map<string, string>()
  for (const action of input?.availableActions() ?? []) {
    for (const code of input?.bindingsFor(action) ?? []) {
      const isTouch = code.startsWith(TOUCH_CODE_PREFIX) && !isUnknownTouchCode(code)
      if (isTouch && !bound.has(code)) bound.set(code, action)
    }
  }
  return bound
}

/** Warns of each of `codes` that is no button of the piece's `html`, read in a loose `<template>`: nothing mounts, draws or loads. */
function warnMissingButtons(codes: readonly string[], html: string): void {
  const template = document.createElement('template')
  template.innerHTML = html
  const buttons = touchButtons(template.content)
  for (const code of codes) {
    if (buttons.has(code)) continue
    const name = JSON.stringify(code.slice(TOUCH_CODE_PREFIX.length))
    console.warn(
      `[waica] touch binding ${JSON.stringify(code)} has no button: the project's ${TOUCH_CONTROLS_PIECE} piece has no element with data-touch=${name}.`,
    )
  }
}

/** Is the device's primary pointer coarse (a phone or a tablet)? False where `matchMedia` is missing. */
function primaryPointerIsCoarse(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
}

/**
 * The on-screen touch controls (ADR 0045): the `touch-controls` UI Piece
 * over the game view, whose stick and buttons press `Touch:` codes in the
 * Input. They show when some Action binds a `Touch:` code and the mode
 * says so: `'always'`, `'never'`, or `'auto'` while touch is the last
 * physical input (using the primary pointer before any input).
 * Like every piece they draw only while the game simulates. The piece is
 * mounted the first time they show and again whenever it goes away (a
 * scene that listed it unloads) or the project defines its own, so a
 * project's `src/ui/touch-controls.html` wins even when its first scene
 * loads after the game started. The first frame warns of each bound code of
 * the project's own naming (`Touch:Order`) its piece has no button for,
 * whether the controls show or not.
 */
export class TouchControls {
  private chosen: TouchControlsMode
  private readonly bound: ReadonlyMap<string, string>
  private readonly coarse = primaryPointerIsCoarse()
  private readonly sink: TouchSink | undefined
  private readonly stopFollowingInput: (() => void) | undefined
  private shown = false
  private checkedButtons = false
  private pad: TouchPad | null = null

  constructor(private readonly options: TouchControlsOptions) {
    this.chosen = options.mode === undefined ? 'auto' : (checkedMode(options.mode) ?? 'auto')
    this.bound = boundTouchCodes(options.input)
    this.sink = options.input && touchSinkOf(options.input)
    this.stopFollowingInput = this.sink?.onReset((reason) => {
      // A device switch can happen during the gamepad poll, before the frame hides the pad.
      if (reason === 'release' || this.mode === 'auto') options.cancelLook?.()
    })
  }

  /** The mode; setting it takes effect on the next frame, and an unknown one warns and changes nothing. */
  get mode(): TouchControlsMode {
    return this.chosen
  }

  set mode(mode: TouchControlsMode) {
    this.chosen = checkedMode(mode) ?? this.chosen
    if (!this.wanted()) this.options.cancelLook?.()
  }

  /** Are the controls shown (they draw while the game simulates)? Updated once a frame. */
  get visible(): boolean {
    return this.shown
  }

  /** @internal A first touch can start an orbit drag even before auto has shown the pad. */
  get lookEnabled(): boolean {
    return this.bound.size > 0 && this.mode !== 'never'
  }

  /** @internal A custom background may receive touches; none of its controls are a look surface. */
  isFreeArea(path: readonly EventTarget[]): boolean {
    const root = this.pad?.root
    if (!root) return false
    const index = path.indexOf(root)
    return index >= 0 && !path.slice(0, index).some((part) => part instanceof Element && part.hasAttribute('data-touch'))
  }

  /** The game loop, once a frame: shows or hides the controls as their mode, the device and the bindings say. */
  sync(): void {
    if (!this.checkedButtons) this.checkButtons()
    const wanted = this.wanted()
    if (wanted && this.shown && this.lostPiece()) this.mount()
    if (wanted === this.shown) return
    this.shown = wanted
    if (wanted) this.mount()
    else this.unmount()
  }

  /** Lets go of every control and stops listening (the Game goes away). */
  dispose(): void {
    this.stopFollowingInput?.()
    this.pad?.dispose()
    this.pad = null
    this.shown = false
  }

  /** Only names of the project's own can be mistyped here: a piece may leave out a stock control on purpose. */
  private checkButtons(): void {
    this.checkedButtons = true
    const named = [...this.bound.keys()].filter((code) => !TOUCH_CODES.includes(code))
    if (named.length > 0) warnMissingButtons(named, this.options.source(TOUCH_CONTROLS_PIECE) ?? '')
  }

  private wanted(): boolean {
    if (this.bound.size === 0) return false
    switch (this.chosen) {
      case 'always':
        return true
      case 'never':
        return false
      case 'auto':
        return this.sink?.lastInputWasTouch() ?? this.coarse
    }
  }

  /** Is the piece the pad listens on gone: unmounted with a scene, or replaced by the project's own? */
  private lostPiece(): boolean {
    return this.pad?.root !== this.options.ui.element(TOUCH_CONTROLS_PIECE)
  }

  private mount(): void {
    const { ui } = this.options
    if (!ui.has(TOUCH_CONTROLS_PIECE)) ui.define(TOUCH_CONTROLS_PIECE, DEFAULT_TOUCH_CONTROLS_PIECE)
    ui.show(TOUCH_CONTROLS_PIECE)
    const root = ui.element(TOUCH_CONTROLS_PIECE)
    if (!root || !this.sink || this.pad?.root === root) return
    // A pad on a piece that went away lets go of what it held.
    this.pad?.dispose()
    this.pad = new TouchPad({
      root, sink: this.sink, bound: this.bound,
      accepts: (event) => this.mode !== 'auto' || event.pointerType !== 'mouse',
    })
  }

  private unmount(): void {
    this.pad?.release()
    this.options.ui.hide(TOUCH_CONTROLS_PIECE)
  }
}
