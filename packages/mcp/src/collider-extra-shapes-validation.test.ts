import { describe, expect, it } from 'vitest'
import { colliderParamFindings } from './physics-param-validation.js'

// Issue #472, ADR 0072: a Collider's `shapes`, each a shape by the rules of its own.

const FILE = 'src/scenes/main.scene.json'
const LEG = { size: [0.2, 0.9, 0.2], offset: [0.9, 0.45, 0.9] }

const findingsOf = (props: unknown) => colliderParamFindings(props, FILE, 'Table')

describe('colliderParamFindings: the extra shapes (issue #472)', () => {
  it('accepts a table, and a shape that leaves out what a new one has', () => {
    const shapes = [LEG, {}, { shape: 'sphere', radius: 0.1 }, { shape: 'capsule', radius: 0.2, height: 1, rotation: [0, 0, 90] }, { shape: 'cylinder' }]
    expect(findingsOf({ size: [2, 0.2, 2], offset: [0, 1, 0], shapes })).toEqual([])
    expect(findingsOf({ shapes: [] })).toEqual([])
  })

  it.each([['legs'], [null], [{ 0: LEG }]])('reports a list that is %j', (shapes) => {
    const [finding, ...rest] = findingsOf({ shapes })
    expect(rest).toEqual([])
    expect(finding).toMatchObject({ severity: 'error', code: 'invalid-collider-param', file: FILE, ref: 'Table:Collider.shapes' })
  })

  it.each<[string, unknown, string]>([
    ['null', null, ''],
    ['a number', 7, ''],
    ['a list', [1, 1, 1], ''],
    ['a mesh', { shape: 'mesh' }, '.shape'],
    ['a hull', { shape: 'hull' }, '.shape'],
    ['a negative radius', { shape: 'sphere', radius: -1 }, '.radius'],
    ['a radius in text', { shape: 'sphere', radius: '2' }, '.radius'],
    ['a flat size', { size: [1, 0, 1] }, '.size'],
    ['a capsule shorter than twice its radius', { shape: 'capsule', radius: 0.5, height: 0.6 }, '.height'],
    ['a short rotation', { rotation: [0, 90] }, '.rotation'],
    ['an offset in text', { offset: 'up' }, '.offset'],
  ])('reports one that is or has %s, by its place in the list', (_name, bad, field) => {
    const findings = findingsOf({ shapes: [LEG, bad, LEG] })
    expect(findings.map(({ code, ref }) => [code, ref])).toEqual([['invalid-collider-param', `Table:Collider.shapes[1]${field}`]])
    expect(findings[0]?.message).toContain(`Collider shapes[1]${field} must be`)
  })

  it('reports them after what is wrong with the shape of its own', () => {
    expect(findingsOf({ shape: 'cone', shapes: [{ shape: 'cone', radius: 0 }, 1] }).map(({ ref }) => ref)).toEqual([
      'Table:Collider.shape',
      'Table:Collider.shapes[0].shape',
      'Table:Collider.shapes[0].radius',
      'Table:Collider.shapes[1]',
    ])
  })
})
