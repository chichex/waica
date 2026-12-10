import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { platformerMotorParamFindings, solidParamFindings } from './solid-param-validation.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// Solid.oneWay is a flag a string would silently turn on (even "false"), and
// PlatformerMotor.maxSlope a range of degrees: issue #286.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const FILE = 'src/scenes/main.scene.json'

describe('Solid and PlatformerMotor params', () => {
  it('accepts an absent or boolean oneWay and a maxSlope from 0 to 89', () => {
    for (const props of [undefined, {}, { oneWay: true }, { oneWay: false, width: 3 }]) {
      expect(solidParamFindings(props, FILE, 'Ledge')).toEqual([])
    }
    for (const maxSlope of [0, 45, 89]) {
      expect(platformerMotorParamFindings({ maxSlope }, FILE, 'Player')).toEqual([])
    }
  })

  it('reports a oneWay that is not true or false and a maxSlope outside 0 to 89', () => {
    for (const oneWay of ['false', 1, null]) {
      const [finding, ...rest] = solidParamFindings({ oneWay }, FILE, 'Ledge')
      expect(rest).toEqual([])
      expect(finding).toMatchObject({ severity: 'error', code: 'invalid-solid-param', ref: 'Ledge:Solid.oneWay' })
      expect(finding?.message).toContain('oneWay must be true or false')
    }
    for (const maxSlope of [-1, 90, '45', Number.NaN]) {
      expect(platformerMotorParamFindings({ maxSlope }, FILE, 'Player').map((finding) => finding.ref)).toEqual([
        'Player:PlatformerMotor.maxSlope',
      ])
    }
  })

  it('leaves the motor params older than maxSlope to their slider hints', () => {
    expect(platformerMotorParamFindings({ moveSpeed: 40, gravity: 300 }, FILE, 'Player')).toEqual([])
  })
})

describe('Solid and PlatformerMotor params in validate_project', () => {
  it('reaches them from a scene entity, a prefab and an override', async () => {
    const project = await makeProject({
      'src/tiles/ledge.tile.json': JSON.stringify({
        waicaPrefab: 1,
        type: 'tile',
        components: [{ type: 'Solid', props: { width: 3, height: 0.5, oneWay: 'yes' } }],
      }),
      [FILE]: JSON.stringify({
        waicaScene: 3,
        entities: [
          { name: 'Ledge', prefab: 'tiles/ledge', overrides: { Solid: { oneWay: 0 } } },
          { name: 'Block', components: [{ type: 'Solid', props: { oneWay: 'false' } }] },
          { name: 'Runner', components: [{ type: 'PlatformerMotor', props: { maxSlope: 120 } }] },
        ],
      }),
    })
    roots.push(project)
    const { findings } = await validateProject(project)
    const refs = (code: string) => findings.filter((finding) => finding.code === code).map((finding) => finding.ref)

    expect(refs('invalid-solid-param')).toEqual(['tiles/ledge:Solid.oneWay', 'Ledge:Solid.oneWay', 'Block:Solid.oneWay'])
    expect(refs('invalid-platformer-motor-param')).toEqual(['Runner:PlatformerMotor.maxSlope'])
  })
})
