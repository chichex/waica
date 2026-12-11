import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { spawnerParamFindings } from './spawner-param-validation.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// Issue #201: a Spawner's offset is a vector3 and its numbers keep the
// bounds its inspector declares.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const FILE = 'src/scenes/main.scene.json'
const refs = (props: unknown): Array<string | undefined> => spawnerParamFindings(props, FILE, 'Nest').map((finding) => finding.ref)

describe('Spawner params', () => {
  it('accepts the defaults, absent params and authored values in bounds', () => {
    expect(spawnerParamFindings(undefined, FILE, 'Nest')).toEqual([])
    expect(spawnerParamFindings({}, FILE, 'Nest')).toEqual([])
    expect(spawnerParamFindings({ prefab: 'characters/blob', interval: 4, max: 3, range: 6, offset: [0, -1.2, 0] }, FILE, 'Nest')).toEqual([])
  })

  it('reports invalid-spawner-param for an offset that is not three finite numbers', () => {
    for (const offset of [[0, 1], 'below', 2, [0, Number.NaN, 0], null]) {
      expect(refs({ offset }), JSON.stringify(offset)).toEqual(['Nest:Spawner.offset'])
    }
    const [finding] = spawnerParamFindings({ offset: [0, 1] }, FILE, 'Nest')
    expect(finding).toMatchObject({ severity: 'error', code: 'invalid-spawner-param', file: FILE })
    expect(finding?.message).toContain('three finite numbers [x, y, z]')
  })

  it('reports numbers outside their declared bounds', () => {
    expect(refs({ interval: 0, max: 0, total: -1, range: -2 })).toEqual([
      'Nest:Spawner.interval',
      'Nest:Spawner.max',
      'Nest:Spawner.total',
      'Nest:Spawner.range',
    ])
  })
})

describe('Spawner params in validate_project', () => {
  it('reaches validate_project from a scene entity, a prefab and an override', async () => {
    const project = await makeProject({
      'src/scenes/main.scene.json': JSON.stringify({
        waicaScene: 3,
        entities: [
          { name: 'Nest', components: [{ type: 'Spawner', props: { offset: [0, 1] } }] },
          { name: 'Pool', prefab: 'objects/pool', overrides: { Spawner: { offset: 'below' } } },
        ],
      }),
      'src/objects/pool.object.json': JSON.stringify({
        waicaPrefab: 1,
        type: 'object',
        components: [{ type: 'Spawner', props: { interval: 0 } }],
      }),
    })
    roots.push(project)
    const { findings } = await validateProject(project)
    expect(findings.filter((finding) => finding.code === 'invalid-spawner-param').map((finding) => finding.ref)).toEqual([
      'objects/pool:Spawner.interval',
      'Nest:Spawner.offset',
      'Pool:Spawner.offset',
    ])
  })
})
