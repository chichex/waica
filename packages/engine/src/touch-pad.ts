import {
  isUnknownTouchCode,
  TOUCH_CODE_PREFIX,
  TOUCH_STICK_CODES,
  touchKnobOffset,
  touchStickValues,
  type TouchSink,
  type TouchStickPart,
} from './input-touch.js'

export interface TouchPadOptions {
  /** The mounted `touch-controls` piece's root: its parts are found inside it by `data-touch`. */
  root: HTMLElement
  /** What a control presses in the Input. */
  sink: TouchSink
  /** Each bound `Touch:` code → the first Action that binds it; any other control is hidden. */
  bound: ReadonlyMap<string, string>
  /** In auto mode the still-visible pad must not consume the mouse press that hides it. */
  accepts(event: PointerEvent): boolean
}

/** The pointer that holds the stick, and the stick's centre, travel and knob travel when it took hold. */
interface StickGrip {
  pointerId: number
  x: number
  y: number
  radius: number
  /** How far the knob's centre goes: the travel less the knob's own radius, so it stays inside the stick. */
  knobTravel: number
}

const STICK_CODES: readonly string[] = Object.values(TOUCH_STICK_CODES)

/** `jump` as "Jump", `look_left` and `lookLeft` as "Look left": what a button's label shows. */
export function touchActionLabel(action: string): string {
  const words = action.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function part(root: ParentNode, name: TouchStickPart): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-touch="${name}"]`)
}

/**
 * A piece's buttons by `Touch:` code: the first element of each `data-touch`
 * name, whatever the name, but the stick's own (its parts and its halves).
 * Names are compared, never put in a selector, so none of them can break one.
 */
export function touchButtons(root: ParentNode): Map<string, HTMLElement> {
  const buttons = new Map<string, HTMLElement>()
  for (const element of root.querySelectorAll<HTMLElement>('[data-touch]')) {
    const code = TOUCH_CODE_PREFIX + (element.getAttribute('data-touch') ?? '')
    if (isUnknownTouchCode(code) || STICK_CODES.includes(code) || buttons.has(code)) continue
    buttons.set(code, element)
  }
  return buttons
}

function showPart(element: HTMLElement, shown: boolean): void {
  element.style.display = shown ? '' : 'none'
}

const preventDefault = (event: Event): void => {
  event.preventDefault()
}

/**
 * The pointers on a mounted `touch-controls` piece, as `Touch:` sources
 * (ADR 0045). Each control follows its own pointer, so a thumb on the stick
 * and others on the buttons work at once: the stick from its pointer's
 * `pointerdown` on it to that pointer's `pointerup` or `pointercancel`
 * anywhere, a button while any pointer that went down on it is still down.
 * A pointer that goes down elsewhere and slides onto a control presses nothing.
 * When the Input lets go of every source (the page lost focus or hid), every
 * control lets go too, and a finger still down presses again by touching again.
 */
export class TouchPad {
  private readonly stick: HTMLElement | null
  private readonly knob: HTMLElement | null
  private grip: StickGrip | null = null
  /** Each shown button's code → its element and its `pointerdown` listener. */
  private readonly buttons = new Map<string, { element: HTMLElement; onDown: (event: PointerEvent) => void }>()
  /** Each pressed button's code → the pointers holding it. */
  private readonly holds = new Map<string, Set<number>>()
  private readonly stopFollowingInput: () => void

  constructor(private readonly options: TouchPadOptions) {
    const { root, bound } = options
    this.stick = part(root, 'stick')
    this.knob = this.stick ? part(this.stick, 'knob') : null
    const stickBound = STICK_CODES.some((code) => bound.has(code))
    if (this.stick) showPart(this.stick, stickBound)
    if (this.stick && stickBound) this.stick.addEventListener('pointerdown', this.onStickDown)
    for (const [code, element] of touchButtons(root)) this.wireButton(code, element)
    // A long press would open the browser's menu over the controls.
    root.addEventListener('contextmenu', preventDefault)
    window.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    window.addEventListener('pointercancel', this.onUp)
    this.stopFollowingInput = options.sink.onReset((reason) => {
      if (reason === 'release') this.release()
    })
  }

  /** The piece's root the controls were found in. */
  get root(): HTMLElement {
    return this.options.root
  }

  /** Lets go of every control: the stick re-centres and every button rises. */
  release(): void {
    this.centreStick()
    for (const code of [...this.holds.keys()]) this.raise(code)
  }

  /** Lets go and stops listening. */
  dispose(): void {
    this.release()
    this.stick?.removeEventListener('pointerdown', this.onStickDown)
    for (const { element, onDown } of this.buttons.values()) element.removeEventListener('pointerdown', onDown)
    this.options.root.removeEventListener('contextmenu', preventDefault)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onUp)
    this.stopFollowingInput()
  }

  private wireButton(code: string, element: HTMLElement): void {
    const action = this.options.bound.get(code)
    showPart(element, action !== undefined)
    if (action === undefined) return
    const label = element.querySelector('[data-touch-label]')
    if (label) label.textContent = touchActionLabel(action)
    const onDown = (event: PointerEvent): void => this.onButtonDown(code, event)
    element.addEventListener('pointerdown', onDown)
    this.buttons.set(code, { element, onDown })
  }

  private onStickDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.options.accepts(event) || this.grip || !this.stick) return
    event.preventDefault()
    const rect = this.stick.getBoundingClientRect()
    this.grip = {
      pointerId: event.pointerId,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      radius: rect.width / 2,
      knobTravel: rect.width / 2 - (this.knob?.getBoundingClientRect().width ?? 0) / 2,
    }
    this.moveStick(event)
  }

  private onButtonDown(code: string, event: PointerEvent): void {
    if (event.button !== 0 || !this.options.accepts(event)) return
    event.preventDefault()
    const pointers = this.holds.get(code) ?? new Set<number>()
    if (pointers.size === 0) {
      this.options.sink.press(code)
      this.buttons.get(code)?.element.setAttribute('data-held', '')
    }
    pointers.add(event.pointerId)
    this.holds.set(code, pointers)
  }

  private onMove = (event: PointerEvent): void => {
    if (this.grip?.pointerId === event.pointerId) this.moveStick(event)
  }

  private onUp = (event: PointerEvent): void => {
    if (this.grip?.pointerId === event.pointerId) this.centreStick()
    for (const [code, pointers] of this.holds) {
      if (pointers.delete(event.pointerId) && pointers.size === 0) this.raise(code)
    }
  }

  private moveStick(event: PointerEvent): void {
    const grip = this.grip
    if (!grip) return
    const dx = event.clientX - grip.x
    const dy = event.clientY - grip.y
    for (const [code, value] of touchStickValues(dx, dy, grip.radius)) this.options.sink.setValue(code, value)
    const knob = touchKnobOffset(dx, dy, grip.knobTravel)
    if (this.knob) this.knob.style.transform = `translate(${knob.x}px, ${knob.y}px)`
  }

  private centreStick(): void {
    this.grip = null
    for (const code of STICK_CODES) this.options.sink.setValue(code, 0)
    if (this.knob) this.knob.style.transform = ''
  }

  private raise(code: string): void {
    this.holds.delete(code)
    this.options.sink.release(code)
    this.buttons.get(code)?.element.removeAttribute('data-held')
  }
}
