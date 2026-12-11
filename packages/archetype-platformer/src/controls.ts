import type { InputBindings } from '@waica/engine'

/**
 * Platformer actions: the legacy keyboard defaults plus the left stick, D-pad
 * and A (ADR 0023), and `down`, which with jump drops through a one-way
 * platform (ADR 0036). On a touch screen the on-screen stick moves and its A
 * jumps (ADR 0045); down stays off the stick, where a drifting thumb would
 * turn a jump into a drop.
 */
export const PLATFORMER_BINDINGS: Readonly<InputBindings> = {
  left: ['ArrowLeft', 'KeyA', 'Gamepad:LeftStickLeft', 'Gamepad:DPadLeft', 'Touch:StickLeft'],
  right: ['ArrowRight', 'KeyD', 'Gamepad:LeftStickRight', 'Gamepad:DPadRight', 'Touch:StickRight'],
  jump: ['Space', 'ArrowUp', 'KeyW', 'Gamepad:A', 'Touch:A'],
  down: ['ArrowDown', 'KeyS', 'Gamepad:LeftStickDown', 'Gamepad:DPadDown'],
}

/** Friendly labels shown by the editor's controls panel. */
export const PLATFORMER_ACTION_LABELS: Readonly<Record<string, string>> = {
  left: 'Move left',
  right: 'Move right',
  jump: 'Jump',
  down: 'Down (with jump: drop through)',
}
