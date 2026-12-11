import type { InputBindings } from '@waica/engine'

/** Isometric actions: screen-relative movement, interact and attack; keys, the left stick, D-pad, A and X (ADR 0023), the on-screen stick, A and B (ADR 0045). */
export const ISOMETRIC_BINDINGS: Readonly<InputBindings> = {
  up: ['ArrowUp', 'KeyW', 'Gamepad:LeftStickUp', 'Gamepad:DPadUp', 'Touch:StickUp'],
  down: ['ArrowDown', 'KeyS', 'Gamepad:LeftStickDown', 'Gamepad:DPadDown', 'Touch:StickDown'],
  left: ['ArrowLeft', 'KeyA', 'Gamepad:LeftStickLeft', 'Gamepad:DPadLeft', 'Touch:StickLeft'],
  right: ['ArrowRight', 'KeyD', 'Gamepad:LeftStickRight', 'Gamepad:DPadRight', 'Touch:StickRight'],
  interact: ['KeyE', 'Space', 'Gamepad:A', 'Touch:A'],
  attack: ['KeyX', 'KeyJ', 'Gamepad:X', 'Touch:B'],
}

export const ISOMETRIC_ACTION_LABELS: Readonly<Record<string, string>> = {
  up: 'Move up',
  down: 'Move down',
  left: 'Move left',
  right: 'Move right',
  interact: 'Interact',
  attack: 'Attack',
}
