import type { InputBindings } from '@waica/engine'

/**
 * Third-person actions (issue #181 G-17): move with WASD, the arrows or the
 * left stick; jump, attack, run and dodge; orbit with the locked mouse,
 * Q/E or the right stick. Touch uses the on-screen stick, A/X/B for
 * jump/attack/dodge, and a drag in the free area to orbit.
 */
export const THIRD_PERSON_BINDINGS: Readonly<InputBindings> = {
  up: ['KeyW', 'ArrowUp', 'Gamepad:LeftStickUp', 'Touch:StickUp'],
  down: ['KeyS', 'ArrowDown', 'Gamepad:LeftStickDown', 'Touch:StickDown'],
  left: ['KeyA', 'ArrowLeft', 'Gamepad:LeftStickLeft', 'Touch:StickLeft'],
  right: ['KeyD', 'ArrowRight', 'Gamepad:LeftStickRight', 'Touch:StickRight'],
  jump: ['Space', 'Gamepad:A', 'Touch:A'],
  attack: ['Mouse:Left', 'KeyJ', 'Gamepad:X', 'Touch:X'],
  run: ['ShiftLeft', 'ShiftRight', 'Gamepad:LB'],
  dodge: ['KeyC', 'Gamepad:B', 'Touch:B'],
  look_left: ['KeyQ', 'Gamepad:RightStickLeft'],
  look_right: ['KeyE', 'Gamepad:RightStickRight'],
  look_up: ['Gamepad:RightStickUp'],
  look_down: ['Gamepad:RightStickDown'],
}

export const THIRD_PERSON_ACTION_LABELS: Readonly<Record<string, string>> = {
  up: 'Move forward',
  down: 'Move back',
  left: 'Move left',
  right: 'Move right',
  jump: 'Jump',
  attack: 'Attack',
  run: 'Run',
  dodge: 'Roll',
  look_left: 'Orbit left',
  look_right: 'Orbit right',
  look_up: 'Look up',
  look_down: 'Look down',
}
