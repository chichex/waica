import { describe, expect, it } from 'vitest'
import { colliderParamFindings } from './physics-param-validation.js'

const FILE = 'src/scenes/main.scene.json'
const findingsOf = (props: unknown) => colliderParamFindings(props, FILE, 'Dog')

describe('colliderParamFindings: the layers a body goes through (issue #569)', () => {
  it('accepts valid layers, "*" and an empty list', () => {
    for (const passesThrough of [[], ['*'], ['people', 'dogs']]) expect(findingsOf({ passesThrough })).toEqual([])
  })

  it('checks each entry as one of a mask, as a Collider param', () => {
    expect(findingsOf({ passesThrough: 'people' }).map(({ code, ref }) => [code, ref])).toEqual([
      ['invalid-collider-param', 'Dog:Collider.passesThrough'],
    ])
    const findings = findingsOf({ passesThrough: ['ok', 'Bad', 7, 'ok'] })
    expect(findings.map(({ severity, code, ref }) => [severity, code, ref])).toEqual([
      ['error', 'invalid-collider-param', 'Dog:Collider.passesThrough[1]'],
      ['error', 'invalid-collider-param', 'Dog:Collider.passesThrough[2]'],
      ['warning', 'duplicate-collision-mask-entry', 'Dog:Collider.passesThrough[3]'],
    ])
    expect(findings[0]?.message).toContain('Collider.passesThrough')
  })
})
