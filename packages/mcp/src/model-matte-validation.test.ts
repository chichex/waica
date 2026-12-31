import { describe, expect, it } from 'vitest'
import { modelMatteFindings } from './model-matte-validation.js'

const FILE = 'src/scenes/main.scene.json'

describe('Model matte validation', () => {
  it('accepts absent and boolean matte values', () => {
    expect(modelMatteFindings(undefined, FILE, 'Rock')).toEqual([])
    expect(modelMatteFindings({}, FILE, 'Rock')).toEqual([])
    expect(modelMatteFindings({ matte: false }, FILE, 'Rock')).toEqual([])
    expect(modelMatteFindings({ matte: true }, FILE, 'Rock')).toEqual([])
  })

  it('rejects non-boolean matte values', () => {
    expect(modelMatteFindings({ matte: 'true' }, FILE, 'Rock')).toEqual([
      { severity: 'error', code: 'invalid-model-matte', message: 'Model "Rock": matte must be true or false.', file: FILE, ref: 'Rock' },
    ])
  })
})
