import { describe, expect, it } from 'vitest'
import { colliderParamFindings } from './physics-param-validation.js'

const FILE = 'src/scenes/main.scene.json'
const findingsOf = (props: unknown) => colliderParamFindings(props, FILE, 'Wall')

describe('colliderParamFindings: enabled (issue #573)', () => {
  it('accepts a boolean', () => {
    expect(findingsOf({ enabled: false })).toEqual([])
    expect(findingsOf({ enabled: true })).toEqual([])
  })

  it('reports anything else', () => {
    const findings = findingsOf({ enabled: 'no' })

    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ severity: 'error', code: 'invalid-collider-param', file: FILE, ref: 'Wall:Collider.enabled' })
  })
})
