import { describe, expect, it } from 'vitest'
import {
  PLATFORMER_ACTION_LABELS,
  PLATFORMER_BINDINGS,
} from './controls'

describe('platformer controls manifest', () => {
  it('declares the legacy platformer key map plus its pad sources exactly (issue #75 CA-14), the drop-through down (issue #286) and its touch controls (ADR 0045)', () => {
    expect(PLATFORMER_BINDINGS).toEqual({
      left: ['ArrowLeft', 'KeyA', 'Gamepad:LeftStickLeft', 'Gamepad:DPadLeft', 'Touch:StickLeft'],
      right: ['ArrowRight', 'KeyD', 'Gamepad:LeftStickRight', 'Gamepad:DPadRight', 'Touch:StickRight'],
      jump: ['Space', 'ArrowUp', 'KeyW', 'Gamepad:A', 'Touch:A'],
      down: ['ArrowDown', 'KeyS', 'Gamepad:LeftStickDown', 'Gamepad:DPadDown'],
    })
  })

  it('declares a label for every stock action', () => {
    expect(PLATFORMER_ACTION_LABELS).toEqual({
      left: 'Move left',
      right: 'Move right',
      jump: 'Jump',
      down: 'Down (with jump: drop through)',
    })
  })
})
