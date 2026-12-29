// Test support for the on-screen touch controls (ADR 0045): a GameUi with an
// Input, its frame call, its parts, and pointers on them. Never built into dist.
import { vi } from 'vitest'
import { Input, type InputBindings } from './input.js'
import { Stats } from './stats.js'
import { defined } from './test-support.js'
import { TOUCH_CONTROLS_PIECE, type TouchControlsMode } from './touch-controls.js'
import { GameUi } from './ui.js'

export const PLATFORMER: InputBindings = {
  left: ['ArrowLeft', 'Touch:StickLeft'],
  right: ['ArrowRight', 'Touch:StickRight'],
  jump: ['Space', 'Touch:A'],
  shoot: ['KeyF', 'Touch:B'],
}

const disposers: Array<() => void> = []

/** Disposes every UI and Input `makeUi` made: call it after each test. */
export function disposeTouchUis(): void {
  for (const dispose of disposers.splice(0)) dispose()
}

/** A primary pointer that is coarse (a phone, a tablet) or fine (a mouse). */
export function pointerIsCoarse(coarse: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches: coarse && query === '(pointer: coarse)', media: query }) as MediaQueryList,
  )
}

export function makeUi(bindings: InputBindings = PLATFORMER, touchControls?: TouchControlsMode) {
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
export function frame(ui: GameUi): void {
  ui.setActive(true)
}

export function controlPart(ui: GameUi, name: string): HTMLElement {
  return defined(ui.element(TOUCH_CONTROLS_PIECE)?.querySelector<HTMLElement>(`[data-touch="${name}"]`))
}

/** Every `data-touch` element in the page's pieces, shown or hidden: each piece lives in its own shadow root under `host`. */
export function mountedTouchParts(host: HTMLElement): Element[] {
  return [...host.querySelectorAll('*')].flatMap((element) => [...(element.shadowRoot?.querySelectorAll('[data-touch]') ?? [])])
}

interface PointerAt {
  id?: number
  x?: number
  y?: number
  type?: string
}

export function pointer(target: EventTarget, kind: string, { id = 1, x = 0, y = 0, type = 'touch' }: PointerAt = {}): void {
  target.dispatchEvent(
    new PointerEvent(kind, { pointerId: id, clientX: x, clientY: y, button: 0, pointerType: type, bubbles: true, composed: true }),
  )
}

/** The stick drawn 120 px wide with its top-left corner at (20, 200): centre (80, 260), travel 60. */
export function placeStick(ui: GameUi): HTMLElement {
  const stick = controlPart(ui, 'stick')
  vi.spyOn(stick, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 200, 120, 120))
  return stick
}
